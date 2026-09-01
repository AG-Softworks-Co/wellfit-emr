import { describe, expect, mock, test } from "bun:test";
import { createRouterClient } from "@orpc/server";

import type { Context } from "../context";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES } from "../security/permissions";
import { appRouter } from "./index";

interface RetentionClient {
  retentionRecords: {
    create(input: unknown): Promise<unknown>;
    delete(input: unknown): Promise<unknown>;
    listLegalHolds(input: unknown): Promise<unknown>;
    listActiveLegalHolds(input: unknown): Promise<unknown>;
    placeLegalHold(input: unknown): Promise<unknown>;
    liftLegalHold(input: unknown): Promise<unknown>;
  };
}

const session = {
  user: {
    email: "admin@example.com",
    id: "admin-id",
    name: "Admin",
  },
};

function createMockContext<T extends object>(db: T): Context {
  return {
    auth: { api: {} },
    db,
    headers: new Headers(),
    session,
    actor: actorFromRoleMatrix(CLINICAL_ROLES.AUDITOR, {
      userId: session.user.id,
    }),
  } as unknown as Context;
}

function createRetentionClient(db: unknown): RetentionClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db as Record<string, unknown>),
  }) as unknown as RetentionClient;
}

describe("retentionRecordsRouter", () => {
  test("listLegalHolds rejects without entityId and entityType", async () => {
    const client = createRetentionClient({
      insert: mock(),
      select: mock(),
      update: mock(),
    });

    await expect(
      client.retentionRecords.listLegalHolds({
        limit: 10,
        offset: 0,
      })
    ).rejects.toThrow("Provide entityId and entityType.");
  });

  test("listActiveLegalHolds rejects without entityId and entityType", async () => {
    const client = createRetentionClient({
      insert: mock(),
      select: mock(),
      update: mock(),
    });

    await expect(
      client.retentionRecords.listActiveLegalHolds({
        limit: 10,
        offset: 0,
      })
    ).rejects.toThrow("Provide entityId and entityType.");
  });

  test("placeLegalHold creates hold and retention record in transaction", async () => {
    const holdRecord = {
      createdAt: new Date(),
      entityId: "entity-1",
      entityType: "patient",
      id: "hold-id",
      liftedAt: null,
      liftedByUserId: null,
      placedAt: new Date(),
      placedByUserId: session.user.id,
      reason: "Litigation",
      referenceNumber: null,
      updatedAt: new Date(),
    };
    const returning = mock(async () => [holdRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));

    const selectLimit = mock(async () => []);
    const selectWhere = mock(() => ({ limit: selectLimit }));
    const selectFrom = mock(() => ({ where: selectWhere }));
    const select = mock(() => ({ from: selectFrom }));

    const transaction = mock(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ insert, select, update: mock() })
    );
    const db = { insert, select, transaction, update: mock() };
    const client = createRetentionClient(db);

    const result = await client.retentionRecords.placeLegalHold({
      entityId: "entity-1",
      entityType: "patient",
      reason: "Litigation",
    });

    expect(result).toEqual(holdRecord);
    expect(insert).toHaveBeenCalled();
  });

  test("liftLegalHold lifts hold and updates retention flag when no holds remain", async () => {
    const holdRecord = {
      createdAt: new Date(),
      entityId: "entity-1",
      entityType: "patient",
      id: "hold-id",
      liftedAt: new Date(),
      liftedByUserId: session.user.id,
      placedAt: new Date(),
      placedByUserId: session.user.id,
      reason: "Litigation",
      referenceNumber: null,
      updatedAt: new Date(),
    };
    const updateReturning = mock(async () => [holdRecord]);
    const updateWhere = mock(() => ({ returning: updateReturning }));
    const updateSet = mock(() => ({ where: updateWhere }));
    const update = mock(() => ({ set: updateSet }));

    const remainingHolds = mock(async () => []);
    const remainingWhere = mock(() => ({ limit: remainingHolds }));
    const remainingFrom = mock(() => ({ where: remainingWhere }));
    const select = mock(() => ({ from: remainingFrom }));

    const transaction = mock(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ insert: mock(), select, update })
    );
    const db = { insert: mock(), select, transaction, update };
    const client = createRetentionClient(db);

    const result = await client.retentionRecords.liftLegalHold({
      id: "hold-id",
    });

    expect(result).toEqual(holdRecord);
    expect(update).toHaveBeenCalled();
  });

  test("delete rejects when active legal hold exists", async () => {
    const retentionRecordRow = {
      disposalEligibilityDate: null,
      entityId: "entity-1",
      entityType: "patient",
      id: "record-id",
      legalHoldFlag: true,
      retentionClass: "clinical_record",
      triggerDate: new Date(),
    };
    const selectLimit = mock(async () => [retentionRecordRow]);
    const selectWhere = mock(() => ({ limit: selectLimit }));
    const selectFrom = mock(() => ({ where: selectWhere }));

    const activeHold = mock(async () => [
      {
        id: "hold-id",
        reason: "Litigation",
      },
    ]);
    const activeHoldWhere = mock(() => ({ limit: activeHold }));
    const activeHoldFrom = mock(() => ({ where: activeHoldWhere }));

    const selectMock = mock((projection?: unknown) => {
      if (
        projection &&
        typeof projection === "object" &&
        "value" in projection
      ) {
        return { from: selectFrom };
      }
      return { from: activeHoldFrom };
    });

    const db = { insert: mock(), select: selectMock, update: mock() };
    const client = createRetentionClient(db);

    await expect(
      client.retentionRecords.delete({ id: "record-id" })
    ).rejects.toThrow("Cannot delete retention record with active legal hold.");
  });
});
