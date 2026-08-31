import { describe, expect, mock, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES } from "../security/permissions";
import {
  createAuditAwareInsert,
  createAuditChainSelect,
  createPatientLookupDb,
  isAuditChainProjection,
  physicianActorForTests,
} from "../test-utils";
import { appRouter } from "./index";

const session = {
  user: {
    email: "clinician@example.com",
    id: "clinician-id",
    name: "Clinician",
  },
};

const testOrganizationId = "test-organization-id";

function createEncounterLookupDb(
  _encounterId: string,
  options?: { exists?: boolean; patientId?: string; siteId?: string }
): Context["db"] {
  const exists = options?.exists ?? true;
  const limit = mock(async () =>
    exists
      ? [
          {
            patientId: options?.patientId ?? "patient-id",
            siteId: options?.siteId ?? "site-id",
            siteOrganizationId: testOrganizationId,
          },
        ]
      : []
  );
  const where = mock(() => ({ limit }));
  const innerJoin = mock(() => ({ where }));
  const from = mock(() => ({ innerJoin, where }));
  const select = mock((projection?: unknown) => {
    if (isAuditChainProjection(projection)) {
      return createAuditChainSelect();
    }
    return { from };
  });
  return {
    insert: createAuditAwareInsert(),
    select,
  } as unknown as Context["db"];
}

function isCountProjection(projection: unknown): boolean {
  return (
    typeof projection === "object" &&
    projection !== null &&
    "value" in projection
  );
}

function createListDb(rows: unknown[], total = rows.length): Context["db"] {
  const offset = mock(async () => rows);
  const limit = mock(() => ({ offset }));
  const orderBy = mock(() => ({ limit }));
  const listWhere = mock(() => ({ orderBy }));
  const listLeftJoin = mock(() => ({ where: listWhere }));
  const listFrom = mock(() => ({ where: listWhere, leftJoin: listLeftJoin }));

  const totalWhere = mock(async () => [{ value: total }]);
  const totalFrom = mock(() => ({ where: totalWhere }));

  const select = mock((projection?: unknown) => {
    if (isAuditChainProjection(projection)) {
      return createAuditChainSelect();
    }
    if (isCountProjection(projection)) {
      return { from: totalFrom };
    }
    return { from: listFrom };
  });

  const returning = mock(async () => []);
  const values = mock(() => ({ returning }));
  const insert = mock(() => ({ values }));

  return {
    select,
    insert: createAuditAwareInsert(insert),
    update: mock(),
  } as unknown as Context["db"];
}

function createRouterClientForActor(
  db: Context["db"],
  role: (typeof CLINICAL_ROLES)[keyof typeof CLINICAL_ROLES]
) {
  return createRouterClient(appRouter, {
    context: {
      auth: { api: {} },
      db,
      headers: new Headers(),
      session,
      actor: {
        ...actorFromRoleMatrix(role, {
          siteId: null,
          userId: session.user.id,
        }),
        organizationId: testOrganizationId,
      },
    } as unknown as Context,
  });
}

async function expectBadRequest(run: () => Promise<unknown>) {
  try {
    await run();
    throw new Error("Expected BAD_REQUEST");
  } catch (error) {
    expect(error).toBeInstanceOf(ORPCError);
    expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
      "BAD_REQUEST"
    );
  }
}

async function expectForbidden(run: () => Promise<unknown>) {
  try {
    await run();
    throw new Error("Expected FORBIDDEN");
  } catch (error) {
    expect(error).toBeInstanceOf(ORPCError);
    expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
  }
}

describe("priority routers — list scope", () => {
  test("billing-items.list requires encounterId", async () => {
    const client = createRouterClientForActor(
      createEncounterLookupDb("encounter-id"),
      CLINICAL_ROLES.BILLING
    );

    await expectBadRequest(() =>
      client.billingItems.list({ limit: 10, offset: 0 })
    );
  });

  test("interconsultations.list requires encounterId", async () => {
    const client = createRouterClientForActor(
      createEncounterLookupDb("encounter-id"),
      CLINICAL_ROLES.PHYSICIAN
    );

    await expectBadRequest(() =>
      client.interconsultations.list({ limit: 10, offset: 0 })
    );
  });

  test("incapacityCertificates.list requires patientId or encounterId", async () => {
    const client = createRouterClientForActor(
      createPatientLookupDb("patient-id"),
      CLINICAL_ROLES.PHYSICIAN
    );

    await expectBadRequest(() =>
      client.incapacityCertificates.list({ limit: 10, offset: 0 })
    );
  });

  test("appointments.list requires patientId or siteId", async () => {
    const client = createRouterClientForActor(
      createPatientLookupDb("patient-id"),
      CLINICAL_ROLES.RECEPTION
    );

    await expectBadRequest(() =>
      client.appointments.list({ limit: 10, offset: 0 })
    );
  });

  test("appointments.getAvailableSlots rejects a site outside the actor's organization", async () => {
    const limit = mock(async () => [
      { organizationId: "other-organization-id" },
    ]);
    const siteFrom = mock(() => ({ where: mock(() => ({ limit })) }));

    const client = createRouterClientForActor(
      {
        select: mock(() => ({ from: siteFrom })),
        insert: createAuditAwareInsert(mock()),
        update: mock(),
      } as unknown as Context["db"],
      CLINICAL_ROLES.RECEPTION
    );

    await expectForbidden(() =>
      client.appointments.getAvailableSlots({
        fromDate: "2026-09-01T00:00:00.000Z",
        practitionerId: "practitioner-id",
        siteId: "unknown-site",
        toDate: "2026-09-02T00:00:00.000Z",
      })
    );
  });

  test("retentionRecords.list requires entityId and entityType", async () => {
    const client = createRouterClientForActor(
      {
        select: mock(),
        insert: createAuditAwareInsert(),
        update: mock(),
      } as unknown as Context["db"],
      CLINICAL_ROLES.AUDITOR
    );

    await expectBadRequest(() =>
      client.retentionRecords.list({ limit: 10, offset: 0 })
    );
  });
});

describe("priority routers — role enforcement", () => {
  test("patientIdentifiers.list denies security_admin without patients.read", async () => {
    const client = createRouterClientForActor(
      createPatientLookupDb("patient-id"),
      CLINICAL_ROLES.SECURITY_ADMIN
    );

    await expectForbidden(() =>
      client.patientIdentifiers.list({
        limit: 10,
        offset: 0,
        patientId: "patient-id",
      })
    );
  });

  test("patientIdentifiers.list allows reception with patient scope", async () => {
    let selectCalls = 0;
    const patientDb = createPatientLookupDb("patient-id");
    const listDb = createListDb([]);
    const select = mock((projection?: unknown) => {
      if (isAuditChainProjection(projection)) {
        return createAuditChainSelect();
      }
      selectCalls += 1;
      if (selectCalls === 1) {
        return (patientDb.select as ReturnType<typeof mock>)(projection);
      }
      return (listDb.select as ReturnType<typeof mock>)(projection);
    });

    const client = createRouterClient(appRouter, {
      context: {
        auth: { api: {} },
        db: {
          ...listDb,
          insert: listDb.insert,
          select,
          selectDistinct: patientDb.selectDistinct,
        },
        headers: new Headers(),
        session,
        actor: actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION, {
          siteId: null,
          userId: session.user.id,
        }),
      } as unknown as Context,
    });

    const result = await client.patientIdentifiers.list({
      limit: 10,
      offset: 0,
      patientId: "patient-id",
    });

    expect(result).toEqual({
      items: [],
      limit: 10,
      offset: 0,
      total: 0,
    });
  });

  test("billing-items.list allows billing with encounter scope", async () => {
    let selectCalls = 0;
    const encounterDb = createEncounterLookupDb("encounter-id");
    const listDb = createListDb([]);
    const select = mock((projection?: unknown) => {
      if (isAuditChainProjection(projection)) {
        return createAuditChainSelect();
      }
      selectCalls += 1;
      if (selectCalls === 1) {
        return (encounterDb.select as ReturnType<typeof mock>)();
      }
      return (listDb.select as ReturnType<typeof mock>)(projection);
    });

    const client = createRouterClient(appRouter, {
      context: {
        auth: { api: {} },
        db: { ...listDb, select },
        headers: new Headers(),
        session,
        actor: {
          ...actorFromRoleMatrix(CLINICAL_ROLES.BILLING, {
            siteId: null,
            userId: session.user.id,
          }),
          organizationId: testOrganizationId,
        },
      } as unknown as Context,
    });

    const result = await client.billingItems.list({
      encounterId: "encounter-id",
      limit: 10,
      offset: 0,
    });

    expect(result).toEqual({
      items: [],
      limit: 10,
      offset: 0,
      total: 0,
    });
  });

  test("interconsultations.list denies billing role", async () => {
    const client = createRouterClientForActor(
      createEncounterLookupDb("encounter-id"),
      CLINICAL_ROLES.BILLING
    );

    await expectForbidden(() =>
      client.interconsultations.list({
        encounterId: "encounter-id",
        limit: 10,
        offset: 0,
      })
    );
  });

  test("interconsultations.list allows physician with encounter scope", async () => {
    let selectCalls = 0;
    const encounterDb = createEncounterLookupDb("encounter-id");
    const listDb = createListDb([]);
    const select = mock((projection?: unknown) => {
      if (isAuditChainProjection(projection)) {
        return createAuditChainSelect();
      }
      selectCalls += 1;
      if (selectCalls === 1) {
        return (encounterDb.select as ReturnType<typeof mock>)();
      }
      return (listDb.select as ReturnType<typeof mock>)(projection);
    });

    const client = createRouterClient(appRouter, {
      context: {
        auth: { api: {} },
        db: { ...listDb, select },
        headers: new Headers(),
        session,
        actor: physicianActorForTests(session.user.id),
      } as unknown as Context,
    });

    const result = await client.interconsultations.list({
      encounterId: "encounter-id",
      limit: 10,
      offset: 0,
    });

    expect(result).toEqual({
      items: [],
      limit: 10,
      offset: 0,
      total: 0,
    });
  });
});

describe("priority routers — create validation", () => {
  test("incapacityCertificates.create rejects patientId mismatch with encounter", async () => {
    const encounterDb = createEncounterLookupDb("encounter-id", {
      patientId: "encounter-patient-id",
    });

    const client = createRouterClient(appRouter, {
      context: {
        auth: { api: {} },
        db: {
          insert: createAuditAwareInsert(),
          select: encounterDb.select,
          update: mock(),
        } as unknown as Context["db"],
        headers: new Headers(),
        session,
        actor: physicianActorForTests(session.user.id),
      } as unknown as Context,
    });

    await expectBadRequest(() =>
      client.incapacityCertificates.create({
        conceptText: "Acute respiratory infection",
        destinationEntity: "EPS Example",
        encounterId: "encounter-id",
        endDate: "2026-04-30T00:00:00.000Z",
        issuedAt: "2026-04-23T00:00:00.000Z",
        issuedBy: "practitioner-id",
        patientId: "other-patient-id",
        signedAt: "2026-04-23T00:00:00.000Z",
        startDate: "2026-04-23T00:00:00.000Z",
      })
    );
  });
});
