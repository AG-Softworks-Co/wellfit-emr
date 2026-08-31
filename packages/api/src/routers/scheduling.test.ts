import { describe, expect, mock, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES } from "../security/permissions";
import { appRouter } from "./index";
interface SchedulingClient {
  scheduling: {
    blocks: {
      create(input: unknown): Promise<unknown>;
      delete(input: unknown): Promise<unknown>;
      list(input: unknown): Promise<unknown>;
    };
    schedules: {
      create(input: unknown): Promise<unknown>;
      delete(input: unknown): Promise<unknown>;
      list(input: unknown): Promise<unknown>;
    };
    types: {
      create(input: unknown): Promise<unknown>;
      list(input: unknown): Promise<unknown>;
      update(input: unknown): Promise<unknown>;
    };
  };
}

interface MockDb {
  delete?: ReturnType<typeof mock>;
  insert: ReturnType<typeof mock>;
  select: ReturnType<typeof mock>;
  update?: ReturnType<typeof mock>;
}

const session = {
  user: {
    email: "reception@example.com",
    id: "staff-id",
    name: "Reception",
  },
};

const scheduleRecord = {
  createdAt: new Date("2026-04-24T00:00:00.000Z"),
  createdBy: "staff-id",
  effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
  effectiveTo: null,
  endMinute: 720,
  id: "schedule-id",
  practitionerId: "practitioner-id",
  serviceUnitId: null,
  siteId: "site-id",
  slotMinutes: 30,
  startMinute: 480,
  updatedAt: new Date("2026-04-24T00:00:00.000Z"),
  weekday: 1,
};

const testOrganizationId = "test-organization-id";

function receptionActorForTests(userId = "staff-id") {
  return {
    ...actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION, {
      siteId: null,
      userId,
    }),
    organizationId: testOrganizationId,
  };
}

function createSiteLookupSelect() {
  const limit = mock(async () => [{ organizationId: testOrganizationId }]);
  const where = mock(() => ({ limit }));
  const from = mock(() => ({ where }));
  return { from };
}

function isSiteLookupProjection(projection: unknown): boolean {
  return (
    typeof projection === "object" &&
    projection !== null &&
    "organizationId" in projection
  );
}

function withSiteAuthorization(db: MockDb): MockDb {
  const businessSelect = db.select;
  const select = mock((projection?: unknown) => {
    if (isSiteLookupProjection(projection)) {
      return createSiteLookupSelect();
    }
    return businessSelect(projection);
  });
  return { ...db, select };
}

function createMockContext(db: MockDb): Context {
  return {
    auth: { api: {} },
    db,
    headers: new Headers(),
    session,
    actor: receptionActorForTests("staff-id"),
  } as unknown as Context;
}

function createSchedulingClient(db: MockDb): SchedulingClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db),
  }) as unknown as SchedulingClient;
}

describe("schedulingRouter", () => {
  describe("schedules", () => {
    test("creates a schedule with generated id and createdBy", async () => {
      const returning = mock(async () => [scheduleRecord]);
      const values = mock(() => ({ returning }));
      const insert = mock(() => ({ values }));
      const select = mock();
      const db = withSiteAuthorization({ insert, select });
      const client = createSchedulingClient(db);

      const result = await client.scheduling.schedules.create({
        endMinute: 720,
        practitionerId: "practitioner-id",
        siteId: "site-id",
        slotMinutes: 30,
        startMinute: 480,
        weekday: 1,
      });

      expect(result).toEqual(scheduleRecord);
      const insertedValue = (
        values as unknown as {
          mock: { calls: unknown[][] };
        }
      ).mock.calls
        .at(0)
        ?.at(0) as Record<string, unknown> | undefined;

      expect(insertedValue).toMatchObject({
        endMinute: 720,
        practitionerId: "practitioner-id",
        siteId: "site-id",
        startMinute: 480,
        weekday: 1,
      });
      expect(typeof insertedValue?.id).toBe("string");
      expect(insertedValue?.createdBy).toBe("staff-id");
    });

    test("rejects a schedule window with start >= end", async () => {
      const returning = mock(async () => [scheduleRecord]);
      const values = mock(() => ({ returning }));
      const insert = mock(() => ({ values }));
      const db = withSiteAuthorization({ insert, select: mock() });
      const client = createSchedulingClient(db);

      try {
        await client.scheduling.schedules.create({
          endMinute: 480,
          practitionerId: "practitioner-id",
          siteId: "site-id",
          startMinute: 720,
          weekday: 1,
        });
        throw new Error("Expected create to reject");
      } catch (error) {
        expect(error).toBeInstanceOf(ORPCError);
        expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
          "BAD_REQUEST"
        );
      }
      expect(values).not.toHaveBeenCalled();
    });

    test("lists schedules for a practitioner and site", async () => {
      const where = mock(() => ({
        orderBy: mock(async () => [scheduleRecord]),
      }));
      const from = mock(() => ({ where }));
      const select = mock(() => ({ from }));
      const db = withSiteAuthorization({ insert: mock(), select });
      const client = createSchedulingClient(db);

      const result = await client.scheduling.schedules.list({
        practitionerId: "practitioner-id",
        siteId: "site-id",
      });

      expect(result).toEqual([scheduleRecord]);
      expect(from).toHaveBeenCalled();
    });

    test("deletes a schedule and returns its id", async () => {
      const returning = mock(async () => [{ id: "schedule-id" }]);
      const where = mock(() => ({ returning }));
      const del = mock(() => ({ where }));
      const existingLimit = mock(async () => [scheduleRecord]);
      const existingWhere = mock(() => ({ limit: existingLimit }));
      const from = mock(() => ({ where: existingWhere }));
      const select = mock(() => ({ from }));
      const db = withSiteAuthorization({
        delete: del,
        insert: mock(),
        select,
      });
      const client = createSchedulingClient(db);

      const result = await client.scheduling.schedules.delete({
        id: "schedule-id",
      });
      expect(result).toEqual({ id: "schedule-id" });
      expect(del).toHaveBeenCalled();
    });

    test("returns NOT_FOUND when deleting a missing schedule", async () => {
      const from = mock(() => ({
        where: mock(() => ({ limit: mock(async () => []) })),
      }));
      const select = mock(() => ({ from }));
      const db = withSiteAuthorization({
        delete: mock(),
        insert: mock(),
        select,
      });
      const client = createSchedulingClient(db);

      try {
        await client.scheduling.schedules.delete({ id: "missing-id" });
        throw new Error("Expected delete to reject");
      } catch (error) {
        expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe(
          "NOT_FOUND"
        );
      }
    });
  });

  describe("blocks", () => {
    const blockRecord = {
      createdAt: new Date("2026-04-24T00:00:00.000Z"),
      createdBy: "staff-id",
      endsAt: new Date("2026-04-25T13:00:00.000Z"),
      id: "block-id",
      practitionerId: null,
      reason: "Mantenimiento",
      siteId: "site-id",
      startsAt: new Date("2026-04-25T12:00:00.000Z"),
      updatedAt: new Date("2026-04-24T00:00:00.000Z"),
    };

    test("creates a site-wide block", async () => {
      const returning = mock(async () => [blockRecord]);
      const values = mock(() => ({ returning }));
      const insert = mock(() => ({ values }));
      const db = withSiteAuthorization({ insert, select: mock() });
      const client = createSchedulingClient(db);

      const result = await client.scheduling.blocks.create({
        endsAt: "2026-04-25T13:00:00.000Z",
        reason: "Mantenimiento",
        siteId: "site-id",
        startsAt: "2026-04-25T12:00:00.000Z",
      });

      expect(result).toEqual(blockRecord);
      const insertedValue = (
        values as unknown as {
          mock: { calls: unknown[][] };
        }
      ).mock.calls
        .at(0)
        ?.at(0) as Record<string, unknown> | undefined;
      expect(insertedValue?.practitionerId).toBeNull();
      expect(insertedValue?.createdBy).toBe("staff-id");
    });

    test("rejects a block with startsAt >= endsAt", async () => {
      const returning = mock(async () => [blockRecord]);
      const values = mock(() => ({ returning }));
      const insert = mock(() => ({ values }));
      const db = withSiteAuthorization({ insert, select: mock() });
      const client = createSchedulingClient(db);

      try {
        await client.scheduling.blocks.create({
          endsAt: "2026-04-25T12:00:00.000Z",
          reason: "Inválido",
          siteId: "site-id",
          startsAt: "2026-04-25T13:00:00.000Z",
        });
        throw new Error("Expected create to reject");
      } catch (error) {
        expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
          "BAD_REQUEST"
        );
      }
      expect(values).not.toHaveBeenCalled();
    });

    test("lists blocks within a date range", async () => {
      const orderBy = mock(async () => [blockRecord]);
      const where = mock(() => ({ orderBy }));
      const from = mock(() => ({ where }));
      const select = mock(() => ({ from }));
      const db = withSiteAuthorization({ insert: mock(), select });
      const client = createSchedulingClient(db);

      const result = await client.scheduling.blocks.list({
        fromDate: "2026-04-25T00:00:00.000Z",
        siteId: "site-id",
        toDate: "2026-04-26T00:00:00.000Z",
      });

      expect(result).toEqual([blockRecord]);
      expect(where).toHaveBeenCalled();
    });
  });

  describe("types", () => {
    const typeRecord = {
      active: true,
      color: "#3b82f6",
      createdAt: new Date("2026-04-24T00:00:00.000Z"),
      defaultDurationMinutes: 30,
      id: "type-id",
      name: "Consulta nueva",
      updatedAt: new Date("2026-04-24T00:00:00.000Z"),
    };

    test("creates an appointment type", async () => {
      const returning = mock(async () => [typeRecord]);
      const values = mock(() => ({ returning }));
      const insert = mock(() => ({ values }));
      const db = { insert, select: mock() };
      const client = createSchedulingClient(db);

      const result = await client.scheduling.types.create({
        defaultDurationMinutes: 30,
        name: "Consulta nueva",
      });

      expect(result).toEqual(typeRecord);
    });

    test("lists appointment types (readable with patients.read)", async () => {
      const orderBy = mock(async () => [typeRecord]);
      const from = mock(() => ({ orderBy }));
      const select = mock(() => ({ from }));
      const db = withSiteAuthorization({ insert: mock(), select });
      const client = createSchedulingClient(db);

      const result = await client.scheduling.types.list({});

      expect(result).toEqual([typeRecord]);
    });

    test("updates an appointment type (deactivate)", async () => {
      const returning = mock(async () => [{ ...typeRecord, active: false }]);
      const where = mock(() => ({ returning }));
      const set = mock(() => ({ where }));
      const update = mock(() => ({ set }));
      const db = { insert: mock(), select: mock(), update };
      const client = createSchedulingClient(db);

      const result = await client.scheduling.types.update({
        active: false,
        id: "type-id",
      });

      expect(result).toMatchObject({ active: false });
    });
  });
});
