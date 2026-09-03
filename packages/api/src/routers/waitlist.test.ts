import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";
import {
  appointment,
  appointmentType,
  appointmentWaitlist,
  patient,
  practitioner,
  practitionerRole,
  practitionerSchedule,
  scheduleBlock,
  site,
} from "@wellfit-emr/db/schema/clinical";

import type { Context } from "../context";
import * as notificationsEnqueue from "../notifications/enqueue";
import { actorFromRoleMatrix } from "../security/authorize";
import type { PatientCareSiteLink } from "../security/patient-horizontal-scope";
import { CLINICAL_ROLES } from "../security/permissions";
import {
  createAuditAwareInsert,
  createAuditChainSelect,
  createPatientCareSiteLinksSelectDistinct,
  isAuditChainProjection,
  physicianActorForTests,
} from "../test-utils";
import { appRouter } from "./index";

interface WaitlistClient {
  appointments: {
    cancel(input: unknown): Promise<unknown>;
  };
  waitlist: {
    add(input: unknown): Promise<unknown>;
    bookFromWaitlist(input: unknown): Promise<unknown>;
    list(input: unknown): Promise<unknown>;
    offer(input: unknown): Promise<unknown>;
    resolve(input: unknown): Promise<unknown>;
  };
}

interface MockDb {
  insert: ReturnType<typeof mock>;
  select: ReturnType<typeof mock>;
  selectDistinct?: ReturnType<typeof mock>;
  transaction?: (fn: (tx: unknown) => unknown) => Promise<unknown>;
  update: ReturnType<typeof mock>;
  updateSet?: ReturnType<typeof mock>;
}

const session = {
  user: {
    email: "clinician@example.com",
    id: "clinician-id",
    name: "Clinician",
  },
};

const testOrganizationId = "test-organization-id";

const REQUESTED_AT = new Date("2026-09-10T10:00:00.000Z");

const openWaitlistRow = {
  createdAt: new Date("2026-09-10T10:00:00.000Z"),
  earliestDate: null,
  id: "waitlist-1",
  latestDate: null,
  modality: "presencial",
  notes: null,
  offeredAt: null,
  patientDocument: "123456",
  patientFirstName: "Marta",
  patientId: "patient-id",
  patientLastName: "Quiroga",
  practitionerId: null,
  practitionerName: null,
  priority: "normal",
  reason: "Control de paciente crónico",
  requestedAt: REQUESTED_AT,
  resolvedAt: null,
  resolutionReason: null,
  resultingAppointmentId: null,
  serviceUnitId: null,
  siteId: "site-id",
  specialtyCode: "MEDGEN",
  specialtyName: "Medicina General",
  status: "waiting",
};

const fullWaitlistRow = {
  id: "waitlist-1",
  patientId: "patient-id",
  practitionerId: null,
  reason: "Control de paciente crónico",
  requestedAt: REQUESTED_AT,
  serviceUnitId: null,
  siteId: "site-id",
  status: "waiting",
};

const appointmentRecord = {
  cancelledAt: null,
  cancelledReason: null,
  createdAt: new Date("2026-09-10T00:00:00.000Z"),
  createdBy: "clinician-id",
  checkedInAt: null,
  durationMinutes: 30,
  encounterId: null,
  id: "appointment-id",
  notes: null,
  patientId: "patient-id",
  practitionerId: "practitioner-id",
  reason: "Consulta general",
  scheduledAt: new Date("2096-09-22T14:00:00.000Z"),
  seriesId: null,
  seriesIndex: null,
  isOverbook: 0,
  serviceUnitId: null,
  siteId: "site-id",
  status: "scheduled",
  typeId: null,
  visitType: null,
  updatedAt: new Date("2026-09-10T00:00:00.000Z"),
};

function projectionKeys(projection: unknown): string[] {
  if (!projection || typeof projection !== "object") {
    return [];
  }
  return Object.keys(projection);
}

interface WaitlistDbOptions {
  appointmentRows?: unknown[];
  appointmentTypeRow?: unknown;
  blockRows?: unknown[];
  careLinks?: PatientCareSiteLink[];
  displayRows?: unknown[];
  duplicateRows?: unknown[];
  fullWaitlistRow?: unknown;
  insertError?: Error;
  openEntryRow?: unknown;
  practitionerRoleRows?: unknown[];
  practitionerRows?: unknown[];
  scheduleRows?: unknown[];
  updateReturning?: unknown[];
}

function queryChain(rows: unknown[]) {
  const limit = mock(async () => rows);
  const orderBy = mock(async () => rows);
  // El builder real de Drizzle es awaitable en cada nivel: `collectBookingIssues`
  // espera el `where` tal cual. Un arreglo con `limit`/`orderBy` adjuntos se
  // puede esperar (resuelve las filas) y seguir encadenando, sin `then` propio.
  const where = mock(() => Object.assign(rows, { limit, orderBy }));
  const secondJoin = mock(() => ({ where }));
  const firstJoin = mock(() => ({ leftJoin: secondJoin, where }));
  return { leftJoin: firstJoin, limit, orderBy, where };
}

function createDispatchSelect(options: WaitlistDbOptions) {
  return mock((projection?: unknown) => {
    if (isAuditChainProjection(projection)) {
      return createAuditChainSelect();
    }
    return {
      from: mock((table: unknown) => {
        if (table === patient) {
          return queryChain([{ id: "patient-id" }]);
        }
        if (table === site) {
          return queryChain([{ organizationId: testOrganizationId }]);
        }
        if (table === appointmentWaitlist) {
          if (projection === undefined) {
            return queryChain(
              options.fullWaitlistRow ? [options.fullWaitlistRow] : []
            );
          }
          const keys = projectionKeys(projection);
          if (
            keys.includes("patientId") &&
            keys.includes("status") &&
            !keys.includes("requestedAt")
          ) {
            return queryChain(
              options.openEntryRow ? [options.openEntryRow] : []
            );
          }
          if (keys.includes("requestedAt")) {
            return queryChain(options.displayRows ?? []);
          }
          return queryChain(options.duplicateRows ?? []);
        }
        if (table === appointmentType) {
          return queryChain(
            options.appointmentTypeRow ? [options.appointmentTypeRow] : []
          );
        }
        if (table === appointment) {
          return queryChain(options.appointmentRows ?? []);
        }
        if (table === practitioner) {
          return queryChain(
            options.practitionerRows ?? [
              { active: true, id: "practitioner-id" },
            ]
          );
        }
        if (table === practitionerRole) {
          return queryChain(
            options.practitionerRoleRows ?? [{ id: "role-id" }]
          );
        }
        if (table === scheduleBlock) {
          return queryChain(options.blockRows ?? []);
        }
        if (table === practitionerSchedule) {
          return queryChain(options.scheduleRows ?? []);
        }
        return queryChain([]);
      }),
    };
  });
}

function createInsertMock(insertReturning: unknown[] = [], error?: Error) {
  const returning = mock(async () => insertReturning);
  const values = mock(() => {
    if (error) {
      throw error;
    }
    return { returning };
  });
  return mock(() => ({ values }));
}

function createUpdateMock(updateReturning: unknown[] = []) {
  const returning = mock(async () => updateReturning);
  const where = mock(() => ({ returning }));
  const set = mock(() => ({ where }));
  return { set, update: mock(() => ({ set })) };
}

function createWaitlistDb(options: WaitlistDbOptions = {}): MockDb {
  const { set: updateSet, update } = createUpdateMock(
    options.updateReturning ?? [{ id: "waitlist-1" }]
  );
  const db: MockDb = {
    insert: createAuditAwareInsert(
      createInsertMock([appointmentRecord], options.insertError)
    ),
    select: createDispatchSelect(options),
    selectDistinct: createPatientCareSiteLinksSelectDistinct(
      options.careLinks ?? [
        { organizationId: testOrganizationId, siteId: "site-id" },
      ]
    ),
    update,
    updateSet,
  };
  return {
    ...db,
    transaction: async (fn: (tx: unknown) => unknown) => fn(db),
  };
}

function createMockContext(db: MockDb, actor?: Context["actor"]): Context {
  return {
    auth: { api: {} },
    db,
    headers: new Headers(),
    session,
    actor: actor ?? physicianActorForTests(session.user.id),
  } as unknown as Context;
}

function createWaitlistClient(db: MockDb, actor?: Context["actor"]) {
  return createRouterClient(appRouter, {
    context: createMockContext(db, actor),
  }) as unknown as WaitlistClient;
}

const addInput = {
  modality: "presencial",
  patientId: "patient-id",
  priority: "normal",
  reason: "Control de paciente crónico",
  siteId: "site-id",
  specialtyCode: "MEDGEN",
  specialtyName: "Medicina General",
};

describe("waitlistRouter", () => {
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

  test("anota al paciente en la lista de espera", async () => {
    const db = createWaitlistDb({ displayRows: [openWaitlistRow] });
    const client = createWaitlistClient(db);

    const result = (await client.waitlist.add(addInput)) as {
      patientName: string;
      status: string;
    };

    expect(result.status).toBe("waiting");
    expect(result.patientName).toBe("Marta Quiroga");
  });

  test("rechaza duplicar la espera del mismo paciente en la sede", async () => {
    const db = createWaitlistDb({ duplicateRows: [{ id: "waitlist-1" }] });
    const client = createWaitlistClient(db);

    try {
      await client.waitlist.add(addInput);
      throw new Error("Expected add to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
    }
  });

  test("rechaza una ventana de fechas invertida", async () => {
    const db = createWaitlistDb();
    const client = createWaitlistClient(db);

    try {
      await client.waitlist.add({
        ...addInput,
        earliestDate: "2026-10-01",
        latestDate: "2026-09-01",
      });
      throw new Error("Expected add to reject with BAD_REQUEST");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("lista con resumen de la cola", async () => {
    const priorityRow = {
      ...openWaitlistRow,
      id: "waitlist-2",
      priority: "priority",
      requestedAt: new Date("2026-09-12T10:00:00.000Z"),
    };
    const db = createWaitlistDb({
      displayRows: [openWaitlistRow, priorityRow],
    });
    const client = createWaitlistClient(db);

    const result = (await client.waitlist.list({ siteId: "site-id" })) as {
      entries: Array<{ id: string }>;
      stats: { priority: number; total: number };
    };

    expect(result.entries).toHaveLength(2);
    expect(result.stats.total).toBe(2);
    expect(result.stats.priority).toBe(1);
  });

  test("niega el listado fuera del alcance de sedes", async () => {
    const db = createWaitlistDb({ displayRows: [openWaitlistRow] });
    const actor = {
      ...actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
        siteId: "other-site",
        userId: "clinician-id",
      }),
      organizationId: null,
    };
    const client = createWaitlistClient(db, actor);

    try {
      await client.waitlist.list({ siteId: "site-id" });
      throw new Error("Expected list to reject with FORBIDDEN");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
      expect((error as Error).message).toBe("Access denied.");
    }
  });

  test("cierra la solicitud con resolve", async () => {
    const cancelledRow = { ...openWaitlistRow, status: "cancelled" };
    const db = createWaitlistDb({
      displayRows: [cancelledRow],
      openEntryRow: {
        notes: null,
        patientId: "patient-id",
        siteId: "site-id",
        status: "waiting",
      },
    });
    const client = createWaitlistClient(db);

    const result = (await client.waitlist.resolve({
      id: "waitlist-1",
      resolutionReason: "Paciente desistió",
    })) as { status: string };

    expect(result.status).toBe("cancelled");
  });

  test("resolve con expiración cierra como expired", async () => {
    const expiredRow = { ...openWaitlistRow, status: "expired" };
    const db = createWaitlistDb({
      displayRows: [expiredRow],
      openEntryRow: {
        notes: null,
        patientId: "patient-id",
        siteId: "site-id",
        status: "waiting",
      },
    });
    const client = createWaitlistClient(db);

    const result = (await client.waitlist.resolve({
      id: "waitlist-1",
      resolutionReason: "Ventana vencida",
      status: "expired",
    })) as { status: string };

    expect(result.status).toBe("expired");
  });

  test("no revela existencia ante fallo de autorización (by-id → NOT_FOUND)", async () => {
    const db = createWaitlistDb({
      openEntryRow: {
        notes: null,
        patientId: "patient-id",
        siteId: "site-id",
        status: "waiting",
      },
    });
    const actor = {
      ...actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
        siteId: "other-site",
        userId: "clinician-id",
      }),
      organizationId: null,
    };
    const client = createWaitlistClient(db, actor);

    try {
      await client.waitlist.offer({ id: "waitlist-1" });
      throw new Error("Expected offer to reject with NOT_FOUND");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe("NOT_FOUND");
      expect((error as Error).message).toBe("Solicitud no encontrada.");
    }
  });

  test("rechaza fecha de ventana inexistente (2026-02-30)", async () => {
    const db = createWaitlistDb();
    const client = createWaitlistClient(db);

    try {
      await client.waitlist.add({ ...addInput, earliestDate: "2026-02-30" });
      throw new Error("Expected add to reject on invalid date");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
    }
  });

  test("traduce el doble-add concurrente (unique) a CONFLICT", async () => {
    const uniqueError = Object.assign(
      new Error(
        "UNIQUE constraint failed: appointment_waitlist.patient_id, appointment_waitlist.site_id"
      ),
      { code: "SQLITE_CONSTRAINT_UNIQUE" }
    );
    const db = createWaitlistDb({ insertError: uniqueError });
    const client = createWaitlistClient(db);

    try {
      await client.waitlist.add(addInput);
      throw new Error("Expected add to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
    }
  });

  test("rechaza profesional que no atiende en la sede", async () => {
    const db = createWaitlistDb({ practitionerRoleRows: [] });
    const client = createWaitlistClient(db);

    try {
      await client.waitlist.add({
        ...addInput,
        practitionerId: "practitioner-id",
      });
      throw new Error("Expected add to reject with BAD_REQUEST");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("offer anexa la nota sin borrar las previas", async () => {
    const offeredRow = {
      ...openWaitlistRow,
      offeredAt: new Date(),
      status: "offered",
    };
    const db = createWaitlistDb({
      displayRows: [offeredRow],
      openEntryRow: {
        notes: "Llamar en la mañana",
        patientId: "patient-id",
        siteId: "site-id",
        status: "waiting",
      },
    });
    const client = createWaitlistClient(db);

    await client.waitlist.offer({ id: "waitlist-1", note: "Segundo intento" });

    const setArg = db.updateSet?.mock.calls.at(0)?.at(0) as
      | { notes?: unknown }
      | undefined;
    expect(setArg).toMatchObject({
      notes: "Llamar en la mañana\n— Segundo intento",
    });
  });

  test("marca la solicitud como ofrecida", async () => {
    const offeredRow = {
      ...openWaitlistRow,
      offeredAt: new Date(),
      status: "offered",
    };
    const db = createWaitlistDb({
      displayRows: [offeredRow],
      openEntryRow: {
        patientId: "patient-id",
        siteId: "site-id",
        status: "waiting",
      },
    });
    const client = createWaitlistClient(db);

    const result = (await client.waitlist.offer({ id: "waitlist-1" })) as {
      status: string;
    };

    expect(result.status).toBe("offered");
    expect(db.update).toHaveBeenCalled();
  });

  test("bookFromWaitlist respeta el hard-block sin override", async () => {
    const db = createWaitlistDb({
      appointmentRows: [
        {
          durationMinutes: 30,
          reason: "Otra cita",
          scheduledAt: new Date("2096-09-22T14:15:00.000Z"),
        },
      ],
      fullWaitlistRow,
      openEntryRow: {
        patientId: "patient-id",
        siteId: "site-id",
        status: "waiting",
      },
    });
    const client = createWaitlistClient(db);

    try {
      await client.waitlist.bookFromWaitlist({
        id: "waitlist-1",
        scheduledAt: "2096-09-22T14:00:00.000Z",
      });
      throw new Error("Expected bookFromWaitlist to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
      const data = (error as ORPCError<"CONFLICT", unknown>).data as {
        issues?: Array<{ code: string }>;
      };
      expect(data.issues?.some((i) => i.code === "patient_overlap")).toBe(true);
    }
  });

  test("bookFromWaitlist agenda con override auditable", async () => {
    const { enqueue } = mockNotifications();
    const db = createWaitlistDb({
      fullWaitlistRow,
      openEntryRow: {
        patientId: "patient-id",
        siteId: "site-id",
        status: "waiting",
      },
    });
    const client = createWaitlistClient(db);

    const result = (await client.waitlist.bookFromWaitlist({
      id: "waitlist-1",
      override: true,
      overrideReason: "Urgencia vital",
      scheduledAt: "2096-09-22T14:00:00.000Z",
    })) as { appointmentId: string; id: string };

    expect(typeof result.appointmentId).toBe("string");
    expect(result.id).toBe("waitlist-1");
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  test("bookFromWaitlist rechaza una solicitud ya cerrada", async () => {
    const db = createWaitlistDb({
      openEntryRow: {
        patientId: "patient-id",
        siteId: "site-id",
        status: "booked",
      },
    });
    const client = createWaitlistClient(db);

    try {
      await client.waitlist.bookFromWaitlist({
        id: "waitlist-1",
        scheduledAt: "2096-09-22T14:00:00.000Z",
      });
      throw new Error("Expected bookFromWaitlist to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("bookFromWaitlist con cierre en carrera → CONFLICT sin segunda cita", async () => {
    // El guard de estado dentro de la tx no afecta filas: otro mostrador ya
    // la gestionó. El throw revierte también la cita insertada en la tx.
    const db = createWaitlistDb({
      fullWaitlistRow,
      openEntryRow: {
        patientId: "patient-id",
        siteId: "site-id",
        status: "waiting",
      },
      updateReturning: [],
    });
    const client = createWaitlistClient(db);

    try {
      await client.waitlist.bookFromWaitlist({
        id: "waitlist-1",
        scheduledAt: "2096-09-22T14:00:00.000Z",
      });
      throw new Error("Expected bookFromWaitlist to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
      expect((error as Error).message).toContain("ya fue gestionada");
    }
  });

  test("bookFromWaitlist avisa fuera de ventana sin bloquear", async () => {
    const { enqueue } = mockNotifications();
    const db = createWaitlistDb({
      fullWaitlistRow: {
        ...fullWaitlistRow,
        earliestDate: "2096-10-01",
        latestDate: "2096-10-31",
      },
      openEntryRow: {
        patientId: "patient-id",
        siteId: "site-id",
        status: "waiting",
      },
    });
    const client = createWaitlistClient(db);

    const result = (await client.waitlist.bookFromWaitlist({
      id: "waitlist-1",
      scheduledAt: "2096-09-22T14:00:00.000Z",
    })) as { appointmentId: string; warning: string | null };

    expect(typeof result.appointmentId).toBe("string");
    expect(result.warning).toContain("ventana");
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  test("cancelar la cita republica el cupo y propone candidatos", async () => {
    mockNotifications();
    // La cita es un lunes a las 14:00; la parrilla cubre weekday 1 todo el día.
    const mondayRecord = {
      ...appointmentRecord,
      scheduledAt: new Date("2096-09-21T14:00:00.000Z"),
    };
    const mondayCancelled = {
      ...mondayRecord,
      cancelledAt: new Date(),
      cancelledReason: "Paciente reprograma",
      status: "cancelled",
    };
    const db = createWaitlistDb({
      appointmentRows: [],
      blockRows: [],
      displayRows: [openWaitlistRow],
      scheduleRows: [
        {
          endMinute: 1020,
          modality: "presencial",
          specialtyCode: "MEDGEN",
          startMinute: 480,
        },
      ],
      updateReturning: [mondayCancelled],
    });
    const select = db.select;
    db.select = mock((projection?: unknown) => {
      if (isAuditChainProjection(projection)) {
        return createAuditChainSelect();
      }
      const dispatched = (
        select as unknown as (projection?: unknown) => {
          from: (table: unknown) => unknown;
        }
      )(projection);
      const from = dispatched.from;
      return {
        from: mock((table: unknown) => {
          if (table === appointment) {
            return queryChain([mondayRecord]);
          }
          return (from as (table: unknown) => unknown)(table);
        }),
      };
    });
    const client = createWaitlistClient(db);

    const result = (await client.appointments.cancel({
      cancelledReason: "Paciente reprograma",
      id: "appointment-id",
    })) as {
      candidates: Array<{ id: string; patientName: string }>;
      releaseDecision: { action: string; reason: string };
      status: string;
    };

    expect(result.status).toBe("cancelled");
    expect(result.releaseDecision.action).toBe("republish");
    expect(result.releaseDecision.reason).toBe("republished");
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.patientName).toBe("Marta Quiroga");
  });

  test("cancelar sobre la hora retira el cupo sin candidatos", async () => {
    mockNotifications();
    const soonRecord = {
      ...appointmentRecord,
      scheduledAt: new Date(Date.now() + 30 * 60_000),
    };
    const soonCancelled = {
      ...soonRecord,
      cancelledAt: new Date(),
      cancelledReason: "Paciente no alcanza a llegar",
      status: "cancelled",
    };
    const db = createWaitlistDb({
      blockRows: [],
      displayRows: [openWaitlistRow],
      scheduleRows: [
        {
          endMinute: 1440,
          modality: "presencial",
          specialtyCode: "MEDGEN",
          startMinute: 0,
        },
      ],
      updateReturning: [soonCancelled],
    });
    const select = db.select;
    db.select = mock((projection?: unknown) => {
      if (isAuditChainProjection(projection)) {
        return createAuditChainSelect();
      }
      const dispatched = (
        select as unknown as (projection?: unknown) => {
          from: (table: unknown) => unknown;
        }
      )(projection);
      const from = dispatched.from;
      return {
        from: mock((table: unknown) => {
          if (table === appointment) {
            return queryChain([soonRecord]);
          }
          return (from as (table: unknown) => unknown)(table);
        }),
      };
    });
    const client = createWaitlistClient(db);

    const result = (await client.appointments.cancel({
      cancelledReason: "Paciente no alcanza a llegar",
      id: "appointment-id",
    })) as {
      candidates: unknown[];
      releaseDecision: { action: string; reason: string };
    };

    expect(result.releaseDecision.action).toBe("retire");
    expect(result.candidates).toEqual([]);
  });
});
