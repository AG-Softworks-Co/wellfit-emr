import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";
import {
  appointment,
  appointmentWaitlist,
  practitionerSchedule,
  scheduleBlock,
} from "@wellfit-emr/db/schema/clinical";

import type { Context } from "../context";
import * as notificationsEnqueue from "../notifications/enqueue";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES } from "../security/permissions";
import {
  createAuditAwareInsert,
  createAuditChainSelect,
  createPatientCareSiteLinksSelectDistinct,
  isAuditChainProjection,
  physicianActorForTests,
} from "../test-utils";
import { appRouter } from "./index";

interface AppointmentsClient {
  appointments: {
    cancel(input: unknown): Promise<unknown>;
    checkIn(input: unknown): Promise<unknown>;
    complete(input: unknown): Promise<unknown>;
    create(input: unknown): Promise<unknown>;
    get(input: unknown): Promise<unknown>;
    getAvailableSlots(input: unknown): Promise<unknown>;
    list(input: unknown): Promise<unknown>;
    markNoShow(input: unknown): Promise<unknown>;
    update(input: unknown): Promise<unknown>;
  };
}

interface MockDb {
  insert: ReturnType<typeof mock>;
  select: ReturnType<typeof mock>;
  selectDistinct?: ReturnType<typeof mock>;
  transaction?: (fn: (tx: unknown) => unknown) => Promise<unknown>;
  update: ReturnType<typeof mock>;
}

interface MockWithCalls {
  mock: {
    calls: unknown[][];
  };
}

const session = {
  user: {
    email: "clinician@example.com",
    id: "clinician-id",
    name: "Clinician",
  },
};

const appointmentRecord = {
  cancelledAt: null,
  cancelledReason: null,
  createdAt: new Date("2026-04-24T00:00:00.000Z"),
  createdBy: "clinician-id",
  checkedInAt: null,
  durationMinutes: 30,
  encounterId: null,
  id: "appointment-id",
  notes: null,
  patientId: "patient-id",
  practitionerId: "practitioner-id",
  reason: "Consulta general",
  scheduledAt: new Date("2026-04-25T10:00:00.000Z"),
  seriesId: null,
  seriesIndex: null,
  isOverbook: 0,
  serviceUnitId: null,
  siteId: "site-id",
  status: "scheduled",
  typeId: null,
  visitType: null,
  updatedAt: new Date("2026-04-24T00:00:00.000Z"),
};

const testOrganizationId = "test-organization-id";

function createPatientLookupSelect() {
  const limit = mock(async () => [{ id: "patient-id" }]);
  const where = mock(() => ({ limit }));
  const from = mock(() => ({ where }));
  return { from };
}

function createSiteLookupSelect() {
  const limit = mock(async () => [{ organizationId: testOrganizationId }]);
  const where = mock(() => ({ limit }));
  const from = mock(() => ({ where }));
  return { from };
}

function isPatientLookupProjection(projection: unknown): boolean {
  return (
    typeof projection === "object" &&
    projection !== null &&
    "id" in projection &&
    !("organizationId" in projection)
  );
}

function isSiteLookupProjection(projection: unknown): boolean {
  return (
    typeof projection === "object" &&
    projection !== null &&
    "organizationId" in projection
  );
}

function withAuthorizationLookups(db: MockDb): MockDb {
  const businessSelect = db.select;
  const select = mock((projection?: unknown) => {
    if (isAuditChainProjection(projection)) {
      return createAuditChainSelect();
    }
    if (isPatientLookupProjection(projection)) {
      return createPatientLookupSelect();
    }
    if (isSiteLookupProjection(projection)) {
      return createSiteLookupSelect();
    }
    return businessSelect(projection);
  });

  return {
    ...db,
    insert: createAuditAwareInsert(db.insert),
    select,
    selectDistinct: createPatientCareSiteLinksSelectDistinct([
      { organizationId: testOrganizationId, siteId: "site-id" },
    ]),
  };
}

function createMockContext(db: MockDb): Context {
  return {
    auth: {
      api: {},
    },
    db,
    headers: new Headers(),
    session,
    actor: physicianActorForTests(session.user.id),
  } as unknown as Context;
}

function createAppointmentsClient(db: MockDb): AppointmentsClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db),
  }) as unknown as AppointmentsClient;
}

/** Adds a transaction passthrough so handlers can run inside `db.transaction`. */
function withTransaction(db: MockDb): MockDb {
  return {
    ...db,
    transaction: async (fn: (tx: unknown) => unknown) => fn(db),
  };
}

/** A thenable mock row-set that also supports `.limit()` chains. */
function chainResult(rows: unknown[]): Promise<unknown[]> & {
  limit: () => Promise<unknown[]>;
} {
  const promise = Promise.resolve(rows);
  return Object.assign(promise, { limit: () => promise });
}

/**
 * Totas las lecturas de negocio devuelven []: sin citas, parrillas ni
 * bloqueos. La vía `override` ahora consulta el motor y la política incluso
 * forzando, así que los tests de override necesitan cadenas reales.
 */
function createEmptyBusinessSelect() {
  return mock(() => ({
    from: mock(() => ({ where: mock(() => chainResult([])) })),
  }));
}

describe("appointmentsRouter", () => {
  /*
   * Los hooks de la bandeja de avisos son efectos del router; con la DB
   * mockeada el wrapper seguro los tragaría con ruido en stderr, así que se
   * espían y se restauran por test.
   */
  const notificationSpies: ReturnType<typeof spyOn>[] = [];
  afterEach(() => {
    for (const restore of notificationSpies.splice(0)) {
      restore.mockRestore();
    }
  });

  function mockNotifications() {
    const enqueue = spyOn(
      notificationsEnqueue,
      "enqueueNotificationSafe"
    ).mockResolvedValue(null);
    const cancel = spyOn(
      notificationsEnqueue,
      "cancelPendingNotificationsSafe"
    ).mockResolvedValue(undefined);
    notificationSpies.push(enqueue, cancel);
    return { cancel, enqueue };
  }
  test("creates an appointment with generated id and scheduled status", async () => {
    const returning = mock(async () => [appointmentRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const select = createEmptyBusinessSelect();
    const db = withTransaction(
      withAuthorizationLookups({
        insert: createAuditAwareInsert(insert),
        select,
        update: mock(),
      })
    );
    const client = createAppointmentsClient(db);

    const result = await client.appointments.create({
      durationMinutes: 30,
      override: true,
      overrideReason: "Backfill histórico del seed",
      patientId: "patient-id",
      practitionerId: "practitioner-id",
      reason: "Consulta general",
      scheduledAt: "2026-04-25T10:00:00.000Z",
      siteId: "site-id",
    });

    expect(result).toEqual(appointmentRecord);
    expect(insert).toHaveBeenCalled();

    const insertedValue = (values as MockWithCalls).mock.calls.at(0)?.at(0) as
      | { id?: unknown; status?: unknown; createdBy?: unknown }
      | undefined;

    expect(insertedValue).toMatchObject({
      durationMinutes: 30,
      patientId: "patient-id",
      practitionerId: "practitioner-id",
      reason: "Consulta general",
      scheduledAt: new Date("2026-04-25T10:00:00.000Z"),
      siteId: "site-id",
      status: "scheduled",
    });
    expect(typeof insertedValue?.id).toBe("string");
    expect(insertedValue?.createdBy).toBe("clinician-id");
  });

  test("rejects booking without override when the practitioner has no schedule", async () => {
    // All business selects return [] → no schedule windows → no_schedule issue.
    const emptyResult = mock(async () => []);
    const from = mock(() => ({ where: mock(() => emptyResult()) }));
    const select = mock(() => ({ from }));
    const db = withTransaction(
      withAuthorizationLookups({
        insert: mock(),
        select,
        update: mock(),
      })
    );
    const client = createAppointmentsClient(db);

    try {
      await client.appointments.create({
        durationMinutes: 30,
        patientId: "patient-id",
        practitionerId: "practitioner-id",
        reason: "Consulta general",
        scheduledAt: "2096-04-25T10:00:00.000Z",
        siteId: "site-id",
      });
      throw new Error("Expected create to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
      const data = (error as ORPCError<"CONFLICT", unknown>).data as {
        issues?: Array<{ code: string }>;
      };
      expect(data.issues?.at(0)?.code).toBe("no_schedule");
    }
  });

  test("rejects overlapping booking for the same patient", async () => {
    const overlapping = {
      scheduledAt: new Date("2096-04-25T10:15:00.000Z"),
      durationMinutes: 30,
      reason: "Control",
    };
    const select = mock((projection?: unknown) => {
      if (isPatientLookupProjection(projection)) {
        return createPatientLookupSelect();
      }
      if (isSiteLookupProjection(projection)) {
        return createSiteLookupSelect();
      }
      return {
        from: mock((table: unknown) => {
          const hasPatientIdColumn =
            typeof table === "object" &&
            table !== null &&
            "patientId" in (table as Record<string, unknown>);
          const result = mock(async () =>
            hasPatientIdColumn ? [overlapping] : []
          );
          return { where: mock(() => result()) };
        }),
      };
    });
    const db = withTransaction(
      withAuthorizationLookups({
        insert: createAuditAwareInsert(mock()),
        select,
        update: mock(),
      })
    );
    const client = createAppointmentsClient(db);

    try {
      await client.appointments.create({
        durationMinutes: 30,
        patientId: "patient-id",
        reason: "Consulta general",
        scheduledAt: "2096-04-25T10:00:00.000Z",
        siteId: "site-id",
      });
      throw new Error("Expected create to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
      const data = (error as ORPCError<"CONFLICT", unknown>).data as {
        issues?: Array<{ code: string }>;
      };
      expect(data.issues?.some((i) => i.code === "patient_overlap")).toBe(true);
    }
  });

  test("rejects override without the appointments.override permission", async () => {
    const db = withTransaction(
      withAuthorizationLookups({
        insert: mock(),
        select: mock(),
        update: mock(),
      })
    );
    const client = createRouterClient(appRouter, {
      context: {
        auth: { api: {} },
        db,
        headers: new Headers(),
        session,
        actor: {
          ...actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION, {
            siteId: null,
            userId: "reception-id",
          }),
          organizationId: testOrganizationId,
        },
      } as unknown as Context,
    }) as unknown as AppointmentsClient;

    try {
      await client.appointments.create({
        durationMinutes: 30,
        override: true,
        overrideReason: "Recepción intenta forzar",
        patientId: "patient-id",
        reason: "Consulta general",
        scheduledAt: "2096-04-25T10:00:00.000Z",
        siteId: "site-id",
      });
      throw new Error("Expected override to reject with FORBIDDEN");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    }
  });

  test("returns NOT_FOUND when appointment does not exist", async () => {
    const limit = mock(async () => []);
    const where = mock(() => ({ limit }));
    const from = mock(() => ({ where }));
    const select = mock(() => ({ from }));
    const db = withAuthorizationLookups({
      insert: createAuditAwareInsert(),
      select,
      update: mock(),
    });
    const client = createAppointmentsClient(db);

    try {
      await client.appointments.get({ id: "missing-id" });
      throw new Error("Expected get to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe("NOT_FOUND");
    }
  });

  test("lists appointments with pagination and date filters", async () => {
    const rowsResult = mock(async () => [appointmentRecord]);
    const offset = mock(() => rowsResult());
    const limit = mock(() => ({ offset }));
    const orderBy = mock(() => ({ limit }));
    const rowsWhere = mock(() => ({ orderBy }));
    const rowsFrom = mock(() => ({ where: rowsWhere }));

    const totalResult = mock(async () => [{ value: 1 }]);
    const totalWhere = mock(() => totalResult());
    const totalFrom = mock(() => ({ where: totalWhere }));

    let businessCall = 0;
    const select = mock((projection?: unknown) => {
      if (isAuditChainProjection(projection)) {
        return createAuditChainSelect();
      }
      if (isPatientLookupProjection(projection)) {
        return createPatientLookupSelect();
      }
      if (isSiteLookupProjection(projection)) {
        return createSiteLookupSelect();
      }
      businessCall += 1;
      return businessCall === 1 ? { from: rowsFrom } : { from: totalFrom };
    });

    const db = withAuthorizationLookups({
      insert: mock(),
      select,
      update: mock(),
    });
    const client = createAppointmentsClient(db);

    const fromDate = new Date("2026-04-01T00:00:00.000Z");
    const toDate = new Date("2026-04-30T23:59:59.999Z");

    const result = (await client.appointments.list({
      fromDate: fromDate.toISOString(),
      limit: 10,
      offset: 0,
      patientId: "patient-id",
      sortBy: "scheduledAt",
      sortDirection: "asc",
      status: "scheduled",
      toDate: toDate.toISOString(),
    })) as { appointments: unknown[]; total: number };

    expect(result.appointments).toEqual([appointmentRecord]);
    expect(result.total).toBe(1);
  });

  test("rejects empty updates", async () => {
    const existingLimit = mock(async () => [appointmentRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update: mock(),
    });
    const client = createAppointmentsClient(db);

    try {
      await client.appointments.update({ id: "appointment-id" });
      throw new Error("Expected update to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
      expect(db.update).not.toHaveBeenCalled();
    }
  });

  test("rejects update on cancelled appointment", async () => {
    const cancelledRecord = { ...appointmentRecord, status: "cancelled" };
    const existingLimit = mock(async () => [cancelledRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update: mock(),
    });
    const client = createAppointmentsClient(db);

    try {
      await client.appointments.update({
        id: "appointment-id",
        reason: "Nueva razón",
      });
      throw new Error("Expected update to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("rejects update with a stale expectedUpdatedAt (optimistic CONFLICT)", async () => {
    const existingLimit = mock(async () => [appointmentRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));
    const update = mock();
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update,
    });
    const client = createAppointmentsClient(db);

    try {
      await client.appointments.update({
        id: "appointment-id",
        reason: "Nueva razón",
        expectedUpdatedAt: new Date(
          appointmentRecord.updatedAt.getTime() - 3_600_000
        ).toISOString(),
      });
      throw new Error("Expected update to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
      expect(update).not.toHaveBeenCalled();
    }
  });

  test("returns FORBIDDEN (not CONFLICT-oracle) when out-of-scope with a stale expectedUpdatedAt", async () => {
    const existingLimit = mock(async () => [appointmentRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));
    const update = mock();
    const base = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update,
    });
    // El paciente solo tiene vínculos en otra organización: el actor (org-wide
    // en test-organization-id) no tiene alcance → FORBIDDEN antes que CONFLICT.
    const db = {
      ...base,
      selectDistinct: createPatientCareSiteLinksSelectDistinct([
        { organizationId: "other-organization-id", siteId: "other-site-id" },
      ]),
    };
    const client = createAppointmentsClient(db);

    try {
      await client.appointments.update({
        id: "appointment-id",
        reason: "Nueva razón",
        expectedUpdatedAt: new Date(
          appointmentRecord.updatedAt.getTime() - 3_600_000
        ).toISOString(),
      });
      throw new Error("Expected update to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
      expect(update).not.toHaveBeenCalled();
    }
  });

  test("applies update when expectedUpdatedAt matches the row", async () => {
    const { cancel } = mockNotifications();
    const existingLimit = mock(async () => [appointmentRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));
    const updatedRecord = { ...appointmentRecord, reason: "Nueva razón" };
    const returning = mock(async () => [updatedRecord]);
    const where = mock(() => ({ returning }));
    const set = mock(() => ({ where }));
    const update = mock(() => ({ set }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update,
    });
    const client = createAppointmentsClient(db);

    const result = (await client.appointments.update({
      id: "appointment-id",
      reason: "Nueva razón",
      expectedUpdatedAt: appointmentRecord.updatedAt.toISOString(),
    })) as { reason: string };

    expect(result.reason).toBe("Nueva razón");
    expect(update).toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });

  test("cancels an appointment with reason", async () => {
    const existingLimit = mock(async () => [appointmentRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));

    const returning = mock(async () => [
      {
        ...appointmentRecord,
        cancelledAt: new Date("2026-04-24T12:00:00.000Z"),
        cancelledReason: "Paciente solicita reprogramar",
        status: "cancelled",
      },
    ]);
    const where = mock(() => ({ returning }));
    const set = mock(() => ({ where }));
    const update = mock(() => ({ set }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update,
    });
    const client = createAppointmentsClient(db);

    const result = await client.appointments.cancel({
      cancelledReason: "Paciente solicita reprogramar",
      id: "appointment-id",
    });

    expect((result as { status: string }).status).toBe("cancelled");
    expect((result as { cancelledReason: string }).cancelledReason).toBe(
      "Paciente solicita reprogramar"
    );
    // Nuevo contrato del gate de slot-release: decisión + candidatos presentes.
    const gated = result as {
      candidates: unknown[];
      releaseDecision: { action: string };
    };
    expect(gated.releaseDecision.action).toBe("retire");
    expect(gated.candidates).toEqual([]);
  });

  test("schedules a reminder notification after creating an appointment", async () => {
    const returning = mock(async () => [appointmentRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const select = createEmptyBusinessSelect();
    const db = withTransaction(
      withAuthorizationLookups({
        insert: createAuditAwareInsert(insert),
        select,
        update: mock(),
      })
    );
    const client = createAppointmentsClient(db);
    const { enqueue } = mockNotifications();

    await client.appointments.create({
      durationMinutes: 30,
      override: true,
      overrideReason: "Backfill histórico del seed",
      patientId: "patient-id",
      practitionerId: "practitioner-id",
      reason: "Consulta general",
      scheduledAt: "2026-04-25T10:00:00.000Z",
      siteId: "site-id",
    });

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]?.[1]).toMatchObject({
      appointmentId: "appointment-id",
      kind: "appointment_reminder",
    });
  });

  test("cancels pending notifications and enqueues the cancellation notice", async () => {
    const existingLimit = mock(async () => [appointmentRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));

    const returning = mock(async () => [
      {
        ...appointmentRecord,
        cancelledAt: new Date("2026-04-24T12:00:00.000Z"),
        cancelledReason: "Paciente solicita reprogramar",
        status: "cancelled",
      },
    ]);
    const where = mock(() => ({ returning }));
    const set = mock(() => ({ where }));
    const update = mock(() => ({ set }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update,
    });
    const client = createAppointmentsClient(db);
    const { cancel, enqueue } = mockNotifications();

    const result = await client.appointments.cancel({
      cancelledReason: "Paciente solicita reprogramar",
      id: "appointment-id",
    });

    expect(cancel).toHaveBeenCalledWith(expect.anything(), "appointment-id");
    expect(enqueue.mock.calls[0]?.[1]).toMatchObject({
      appointmentId: "appointment-id",
      kind: "appointment_cancelled",
    });
    const gated = result as {
      candidates: unknown[];
      releaseDecision: { action: string };
    };
    expect(gated.releaseDecision.action).toBe("retire");
    expect(gated.candidates).toEqual([]);
  });

  test("rejects cancelling already cancelled appointment", async () => {
    const cancelledRecord = { ...appointmentRecord, status: "cancelled" };
    const existingLimit = mock(async () => [cancelledRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update: mock(),
    });
    const client = createAppointmentsClient(db);

    try {
      await client.appointments.cancel({
        cancelledReason: "Doble cancelación",
        id: "appointment-id",
      });
      throw new Error("Expected cancel to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("doble-cancel en carrera → CONFLICT sin re-disparar avisos", async () => {
    // El SELECT ve la cita activa pero el UPDATE condicional no afecta filas:
    // otra hebra la cerró entremedias. No hay notificaciones ni gate.
    const existingLimit = mock(async () => [appointmentRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));

    const returning = mock(async () => []);
    const where = mock(() => ({ returning }));
    const set = mock(() => ({ where }));
    const update = mock(() => ({ set }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update,
    });
    const client = createAppointmentsClient(db);
    const { cancel, enqueue } = mockNotifications();

    try {
      await client.appointments.cancel({
        cancelledReason: "Doble cancelación en carrera",
        id: "appointment-id",
      });
      throw new Error("Expected cancel to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
    }
    expect(cancel).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  test("el gate nunca tumba la cancelación (falla la lectura de waitlist)", async () => {
    mockNotifications();
    const futureRecord = {
      ...appointmentRecord,
      scheduledAt: new Date("2096-09-21T14:00:00.000Z"),
    };
    const futureCancelled = {
      ...futureRecord,
      cancelledAt: new Date(),
      cancelledReason: "Paciente reprograma",
      status: "cancelled",
    };
    const rowsChain = (rows: unknown[]) => {
      const limit = mock(async () => rows);
      const orderBy = mock(async () => rows);
      const where = mock(() => ({ limit, orderBy }));
      const leftJoin = mock(() => ({ leftJoin, where }));
      return { leftJoin, where };
    };
    const businessSelect = mock(() => ({
      from: mock((table: unknown) => {
        if (table === appointment) {
          return rowsChain([futureRecord]);
        }
        if (table === scheduleBlock) {
          return rowsChain([]);
        }
        if (table === practitionerSchedule) {
          return rowsChain([
            {
              endMinute: 1440,
              modality: "presencial",
              specialtyCode: "MEDGEN",
              startMinute: 0,
            },
          ]);
        }
        if (table === appointmentWaitlist) {
          throw new Error("Lectura de waitlist caída");
        }
        return rowsChain([]);
      }),
    }));
    const returning = mock(async () => [futureCancelled]);
    const where = mock(() => ({ returning }));
    const set = mock(() => ({ where }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select: businessSelect,
      update: mock(() => ({ set })),
    });
    const client = createAppointmentsClient(db);

    const result = (await client.appointments.cancel({
      cancelledReason: "Paciente reprograma",
      id: "appointment-id",
    })) as {
      candidates: unknown[];
      releaseDecision: { action: string; message: string };
      status: string;
    };

    expect(result.status).toBe("cancelled");
    expect(result.releaseDecision.action).toBe("retire");
    expect(result.releaseDecision.message).toContain("No se pudo consultar");
    expect(result.candidates).toEqual([]);
  });

  test("checks in a scheduled appointment", async () => {
    const returning = mock(async () => [
      { ...appointmentRecord, status: "checked-in" },
    ]);
    const where = mock(() => ({ returning }));
    const set = mock(() => ({ where }));
    const update = mock(() => ({ set }));
    const existingLimit = mock(async () => [appointmentRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update,
    });
    const client = createAppointmentsClient(db);

    const result = await client.appointments.checkIn({ id: "appointment-id" });

    expect((result as { status: string }).status).toBe("checked-in");
  });

  test("marks a checked-in appointment as no-show with reason", async () => {
    const checkedInRecord = { ...appointmentRecord, status: "checked-in" };
    const existingLimit = mock(async () => [checkedInRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));
    const returning = mock(async () => [
      { ...appointmentRecord, status: "no-show" },
    ]);
    const where = mock(() => ({ returning }));
    const set = mock(() => ({ where }));
    const update = mock(() => ({ set }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update,
    });
    const client = createAppointmentsClient(db);

    const result = await client.appointments.markNoShow({
      id: "appointment-id",
      reason: "Paciente no acudió",
    });

    expect((result as { status: string }).status).toBe("no-show");
  });

  test("completes a checked-in appointment", async () => {
    const checkedInRecord = { ...appointmentRecord, status: "checked-in" };
    const existingLimit = mock(async () => [checkedInRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));
    const returning = mock(async () => [
      { ...appointmentRecord, status: "completed" },
    ]);
    const where = mock(() => ({ returning }));
    const set = mock(() => ({ where }));
    const update = mock(() => ({ set }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      update,
    });
    const client = createAppointmentsClient(db);

    const result = await client.appointments.complete({
      id: "appointment-id",
    });

    expect((result as { status: string }).status).toBe("completed");
  });

  test("rejects reschedule onto an occupied slot without override", async () => {
    const from = mock((table: unknown) => {
      const t = table as Record<string, unknown> | null;
      if (t && "weekday" in t) {
        // practitionerSchedule → sin ventanas → no_schedule
        return { where: mock(() => chainResult([])) };
      }
      // appointment → la cita existente (también para patient/practitioner queries)
      return {
        where: mock(() => chainResult([appointmentRecord])),
      };
    });
    const select = mock(() => ({ from }));
    const db = withTransaction(
      withAuthorizationLookups({
        insert: mock(),
        select,
        update: mock(),
      })
    );
    const client = createAppointmentsClient(db);

    try {
      await client.appointments.update({
        id: "appointment-id",
        scheduledAt: "2096-04-27T10:00:00.000Z",
      });
      throw new Error("Expected update to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
    }
  });

  test("getAvailableSlots returns per-day slot structure", async () => {
    // All business selects return [] → no schedule windows → empty slots per day.
    const emptyResult = mock(async () => []);
    const from = mock(() => ({ where: mock(() => emptyResult()) }));
    const select = mock(() => ({ from }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select,
      update: mock(),
    });
    const client = createAppointmentsClient(db);

    const result = (await client.appointments.getAvailableSlots({
      fromDate: "2026-09-01T00:00:00.000Z",
      practitionerId: "practitioner-id",
      siteId: "site-id",
      toDate: "2026-09-02T00:00:00.000Z",
    })) as {
      days: Array<{ slots: unknown[]; weekday: number }>;
      durationMinutes: number;
    };

    expect(result.durationMinutes).toBe(30);
    expect(result.days).toHaveLength(2);
    expect(result.days[0]?.slots).toEqual([]);
    expect(result.days[0]?.weekday).toBe(new Date(2026, 8, 1).getDay());
  });
});
