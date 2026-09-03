import { describe, expect, mock, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";
import { getTableName } from "drizzle-orm";

import type { Context } from "../context";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES } from "../security/permissions";
import { appRouter } from "./index";

interface SchedulingClient {
  scheduling: {
    availability: {
      filters(input: unknown): Promise<unknown>;
      search(input: unknown): Promise<unknown>;
    };
    blocks: {
      create(input: unknown): Promise<unknown>;
      delete(input: unknown): Promise<unknown>;
      list(input: unknown): Promise<unknown>;
      previewImpact(input: unknown): Promise<unknown>;
    };
    schedules: {
      create(input: unknown): Promise<unknown>;
      delete(input: unknown): Promise<unknown>;
      list(input: unknown): Promise<unknown>;
      update(input: unknown): Promise<unknown>;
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

/** Recorre los `queryChunks` de un SQL de Drizzle sin caer en ciclos y
 *  devuelve los valores paramétricos y strings del query. */
function collectSqlValueStrings(
  node: unknown,
  out: string[],
  seen: Set<object>
): void {
  if (node === null || typeof node !== "object") {
    if (typeof node === "string") {
      out.push(node);
    }
    return;
  }
  if (seen.has(node)) {
    return;
  }
  seen.add(node);
  const record = node as Record<string, unknown>;
  const chunks = record.queryChunks ?? record.chunks;
  if (Array.isArray(chunks)) {
    for (const chunk of chunks) {
      collectSqlValueStrings(chunk, out, seen);
    }
    return;
  }
  const value = record.value;
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === "string") {
        out.push(item);
      }
    }
  }
}

const session = {
  user: {
    email: "supervisor@example.com",
    id: "staff-id",
    name: "Supervisor",
  },
};

const scheduleRecord = {
  bufferMinutes: 0,
  createdAt: new Date("2026-04-24T00:00:00.000Z"),
  createdBy: "staff-id",
  effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
  effectiveTo: null,
  endMinute: 720,
  id: "schedule-id",
  modality: "presencial",
  overbookingLimitPerDay: 2,
  practitionerId: "practitioner-id",
  serviceUnitId: null,
  siteId: "site-id",
  slotMinutes: 30,
  specialtyCode: null,
  specialtyName: null,
  startMinute: 480,
  updatedAt: new Date("2026-04-24T00:00:00.000Z"),
  weekday: 1,
};

const testOrganizationId = "test-organization-id";

function supervisorActorForTests(userId = "staff-id") {
  return {
    ...actorFromRoleMatrix(CLINICAL_ROLES.SCHEDULING_SUPERVISOR, {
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

/**
 * Lookup de `practitioner_role` para `assertPractitionerResponsibleAtSite`
 * (proyección `{ id }` de una sola columna).
 */
function createRoleAwareSelect(rows: unknown[] = [{ id: "role-id" }]) {
  const roleLimit = mock(async () => rows);
  const roleWhere = mock(() => ({ limit: roleLimit }));
  const roleFrom = mock(() => ({ where: roleWhere }));
  return mock((projection?: unknown) => {
    if (
      projection !== null &&
      typeof projection === "object" &&
      Object.keys(projection).length === 1 &&
      "id" in projection
    ) {
      return { from: roleFrom };
    }
    return;
  });
}

function createMockContext(db: MockDb): Context {
  return {
    auth: { api: {} },
    db,
    headers: new Headers(),
    session,
    actor: supervisorActorForTests("staff-id"),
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
      const select = createRoleAwareSelect();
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

    test("rejects a schedule when the practitioner has no active role at the site", async () => {
      const returning = mock(async () => [scheduleRecord]);
      const values = mock(() => ({ returning }));
      const insert = mock(() => ({ values }));
      const select = createRoleAwareSelect([]);
      const db = withSiteAuthorization({ insert, select });
      const client = createSchedulingClient(db);

      try {
        await client.scheduling.schedules.create({
          endMinute: 720,
          practitionerId: "practitioner-id",
          siteId: "site-id",
          startMinute: 480,
          weekday: 1,
        });
        throw new Error("Expected create to reject");
      } catch (error) {
        expect(error).toBeInstanceOf(ORPCError);
        expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
          "BAD_REQUEST"
        );
      }
      expect(insert).not.toHaveBeenCalled();
    });

    test("returns NOT_FOUND when creating a schedule on an unknown site", async () => {
      const returning = mock(async () => [scheduleRecord]);
      const values = mock(() => ({ returning }));
      const insert = mock(() => ({ values }));
      const emptyLimit = mock(async () => []);
      const emptyWhere = mock(() => ({ limit: emptyLimit }));
      const emptyFrom = mock(() => ({ where: emptyWhere }));
      const select = mock((projection?: unknown) => {
        if (isSiteLookupProjection(projection)) {
          return { from: emptyFrom };
        }
        return createRoleAwareSelect()(projection);
      });
      const client = createSchedulingClient({ insert, select });

      try {
        await client.scheduling.schedules.create({
          endMinute: 720,
          practitionerId: "practitioner-id",
          siteId: "site-unknown",
          startMinute: 480,
          weekday: 1,
        });
        throw new Error("Expected create to reject");
      } catch (error) {
        expect(error).toBeInstanceOf(ORPCError);
        expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe(
          "NOT_FOUND"
        );
      }
      expect(insert).not.toHaveBeenCalled();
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

    test("re-validates the practitioner role when effectiveFrom changes", async () => {
      const existingLimit = mock(async () => [scheduleRecord]);
      const existingWhere = mock(() => ({ limit: existingLimit }));
      const existingFrom = mock(() => ({ where: existingWhere }));
      const emptyRoleLimit = mock(async () => []);
      const emptyRoleWhere = mock(() => ({ limit: emptyRoleLimit }));
      const emptyRoleFrom = mock(() => ({ where: emptyRoleWhere }));
      const update = mock();
      const select = mock((projection?: unknown) => {
        if (isSiteLookupProjection(projection)) {
          return createSiteLookupSelect();
        }
        if (
          projection !== null &&
          typeof projection === "object" &&
          Object.keys(projection).length === 1 &&
          "id" in projection
        ) {
          return { from: emptyRoleFrom };
        }
        return { from: existingFrom };
      });
      const db = { insert: mock(), select, update };
      const client = createSchedulingClient(db);

      try {
        await client.scheduling.schedules.update({
          id: "schedule-id",
          effectiveFrom: new Date("2027-06-01T00:00:00.000Z"),
        });
        throw new Error("Expected update to reject");
      } catch (error) {
        expect(error).toBeInstanceOf(ORPCError);
        expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
          "BAD_REQUEST"
        );
      }
      expect(update).not.toHaveBeenCalled();
    });

    test("skips role re-validation when effectiveFrom is unchanged", async () => {
      const existingLimit = mock(async () => [scheduleRecord]);
      const existingWhere = mock(() => ({ limit: existingLimit }));
      const existingFrom = mock(() => ({ where: existingWhere }));
      const updatedRecord = { ...scheduleRecord, slotMinutes: 45 };
      const returning = mock(async () => [updatedRecord]);
      const where = mock(() => ({ returning }));
      const set = mock(() => ({ where }));
      const update = mock(() => ({ set }));
      const select = mock((projection?: unknown) => {
        if (isSiteLookupProjection(projection)) {
          return createSiteLookupSelect();
        }
        return { from: existingFrom };
      });
      const db = { insert: mock(), select, update };
      const client = createSchedulingClient(db);

      const result = (await client.scheduling.schedules.update({
        id: "schedule-id",
        slotMinutes: 45,
      })) as { slotMinutes: number };

      expect(result.slotMinutes).toBe(45);
      expect(update).toHaveBeenCalled();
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

    test("lists appointment types (readable with scheduling.read)", async () => {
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

  describe("availability.filters", () => {
    test("returns distinct specialties and modalities for the site", async () => {
      const rows = [
        {
          modality: "presencial",
          specialtyCode: "MEDGEN",
          specialtyName: "Medicina General",
        },
        {
          modality: "telemedicina",
          specialtyCode: "MEDGEN",
          specialtyName: "Medicina General",
        },
        {
          modality: "presencial",
          specialtyCode: null,
          specialtyName: null,
        },
      ];
      const where = mock(async () => rows);
      const from = mock(() => ({ where }));
      const select = mock((projection?: unknown) => {
        if (isSiteLookupProjection(projection)) {
          return createSiteLookupSelect();
        }
        return { from };
      });
      const db = { insert: mock(), select };
      const client = createSchedulingClient(db);

      const result = await client.scheduling.availability.filters({
        siteId: "site-id",
      });

      expect(result).toEqual({
        modalities: ["presencial", "telemedicina"],
        specialties: [{ code: "MEDGEN", name: "Medicina General" }],
      });
    });
  });

  describe("availability.search", () => {
    test("returns PHI-free candidate slots per day for the range", async () => {
      const day = new Date(2026, 8, 1); // local Tuesday-ish
      const weekday = day.getDay();
      const scheduleRow = {
        schedule: {
          bufferMinutes: 0,
          effectiveFrom: new Date(2026, 0, 1),
          effectiveTo: null,
          endMinute: 570,
          id: "s1",
          modality: "presencial",
          practitionerId: "p1",
          serviceUnitId: null,
          siteId: "site-id",
          slotMinutes: 30,
          specialtyCode: null,
          specialtyName: null,
          startMinute: 480,
          weekday,
        },
        practitionerName: "Dra. Test",
      };
      const appointmentRow = {
        id: "a1",
        practitionerId: "p1",
        scheduledAt: new Date(
          day.getFullYear(),
          day.getMonth(),
          day.getDate(),
          8,
          30
        ),
        durationMinutes: 30,
      };
      const blockRow = {
        // Fuera del rango: no debe aparecer
        id: "b1",
        practitionerId: null,
        siteId: "site-id",
        startsAt: new Date(2026, 8, 30, 9, 0),
        endsAt: new Date(2026, 8, 30, 10, 0),
      };

      const from = mock((table: unknown) => {
        const name = getTableName(table as Parameters<typeof getTableName>[0]);
        if (name === "practitioner_schedule") {
          return {
            leftJoin: mock(() => ({
              where: mock(async () => [scheduleRow]),
            })),
          };
        }
        if (name === "schedule_block") {
          return { where: mock(async () => [blockRow]) };
        }
        if (name === "appointment") {
          return { where: mock(async () => [appointmentRow]) };
        }
        return { where: mock(async () => []) };
      });
      const select = mock((projection?: unknown) => {
        if (isSiteLookupProjection(projection)) {
          return createSiteLookupSelect();
        }
        return { from };
      });
      const db = { insert: mock(), select };
      const client = createSchedulingClient(db);

      const result = (await client.scheduling.availability.search({
        durationMinutes: 30,
        fromDate: new Date(day.getFullYear(), day.getMonth(), day.getDate()),
        siteId: "site-id",
        toDate: new Date(day.getFullYear(), day.getMonth(), day.getDate()),
      })) as {
        days: {
          date: string;
          slots: Record<string, unknown>[];
        }[];
      };

      expect(result.days).toHaveLength(1);
      const slots = result.days[0]?.slots ?? [];
      expect(slots).toHaveLength(3);
      // Candidato a las 08:00 disponible, 08:30 ocupado por la cita activa.
      expect(slots.map((slot) => slot.available)).toEqual([true, false, true]);
      // PHI-free: nunca se expone data del paciente.
      expect(slots[0]).not.toHaveProperty("patientId");
      expect(slots[0]).not.toHaveProperty("patientName");
      expect(slots[0]).not.toHaveProperty("appointmentReason");
      expect(slots[0]).toMatchObject({
        practitionerId: "p1",
        practitionerName: "Dra. Test",
      });
    });

    test("passes the rescheduled appointment id as an exclusion to the query", async () => {
      const day = new Date(2026, 8, 1);
      const weekday = day.getDay();
      const scheduleRow = {
        schedule: {
          bufferMinutes: 0,
          effectiveFrom: new Date(2026, 0, 1),
          effectiveTo: null,
          endMinute: 570,
          id: "s1",
          modality: "presencial",
          practitionerId: "p1",
          serviceUnitId: null,
          siteId: "site-id",
          slotMinutes: 30,
          specialtyCode: null,
          specialtyName: null,
          startMinute: 480,
          weekday,
        },
        practitionerName: "Dra. Test",
      };
      const appointmentRow = {
        id: "a1",
        practitionerId: "p1",
        scheduledAt: new Date(
          day.getFullYear(),
          day.getMonth(),
          day.getDate(),
          8,
          30
        ),
        durationMinutes: 30,
      };

      const whereSpy = mock(async (_conditions: unknown) => [appointmentRow]);
      const from = mock((table: unknown) => {
        const name = getTableName(table as Parameters<typeof getTableName>[0]);
        if (name === "practitioner_schedule") {
          return {
            leftJoin: mock(() => ({
              where: mock(async () => [scheduleRow]),
            })),
          };
        }
        if (name === "schedule_block") {
          return { where: mock(async () => []) };
        }
        if (name === "appointment") {
          return { where: whereSpy };
        }
        return { where: mock(async () => []) };
      });
      const select = mock((projection?: unknown) => {
        if (isSiteLookupProjection(projection)) {
          return createSiteLookupSelect();
        }
        return { from };
      });
      const db = { insert: mock(), select };
      const client = createSchedulingClient(db);

      const result = (await client.scheduling.availability.search({
        durationMinutes: 30,
        excludeAppointmentId: "a1",
        fromDate: new Date(day.getFullYear(), day.getMonth(), day.getDate()),
        siteId: "site-id",
        toDate: new Date(day.getFullYear(), day.getMonth(), day.getDate()),
      })) as {
        days: {
          date: string;
          slots: Record<string, unknown>[];
        }[];
      };

      // El filtro excluye la propia cita del cálculo de ocupación.
      const whereArgs = whereSpy.mock.calls[0]?.[0];
      expect(whereArgs).toBeDefined();
      const sqlValues: string[] = [];
      collectSqlValueStrings(whereArgs, sqlValues, new Set());
      // El `ne(appointment.id, excludeAppointmentId)` llega como parámetro.
      expect(sqlValues.some((value) => value.includes("a1"))).toBe(true);
      // El mock devuelve la fila igualmente, así que la ocupación no cambia:
      // la exclusión se verifica a nivel del SQL generado.
      expect(result.days[0]?.slots.map((slot) => slot.available)).toEqual([
        true,
        false,
        true,
      ]);
    });
  });

  describe("blocks.previewImpact", () => {
    test("counts active appointments overlapping the block without PHI", async () => {
      const rows = [
        {
          durationMinutes: 30,
          id: "a1",
          practitionerId: "p1",
          scheduledAt: new Date("2026-09-01T13:30:00.000Z"),
        },
        {
          durationMinutes: 30,
          id: "a2",
          practitionerId: "p2",
          scheduledAt: new Date("2026-09-01T14:30:00.000Z"),
        },
        {
          durationMinutes: 30,
          id: "a3",
          practitionerId: null,
          scheduledAt: new Date("2026-09-01T15:30:00.000Z"),
        },
      ];
      const where = mock(async () => rows);
      const from = mock(() => ({ where }));
      const select = mock((projection?: unknown) => {
        if (isSiteLookupProjection(projection)) {
          return createSiteLookupSelect();
        }
        return { from };
      });
      const db = { insert: mock(), select };
      const client = createSchedulingClient(db);

      const result = await client.scheduling.blocks.previewImpact({
        endsAt: "2026-09-01T18:00:00.000Z",
        siteId: "site-id",
        startsAt: "2026-09-01T12:00:00.000Z",
      });

      expect(result).toEqual({
        affectedAppointments: 3,
        affectedPractitioners: 2,
        appointments: rows.map((row) => ({
          id: row.id,
          practitionerId: row.practitionerId,
          scheduledAt: row.scheduledAt,
          durationMinutes: row.durationMinutes,
        })),
      });
    });
  });
});
