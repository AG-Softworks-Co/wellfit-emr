/**
 * Tests de integración del Lote 4 (series + tipo de consulta + sobrecupo).
 *
 * Cubre la adaptación a la Agenda v2: la política pura de sobrecupo integrada
 * en la ruta de `override` de `appointments.create` (tope diario, nunca
 * duplicar paciente, no sobre bloqueo, hora extendida fuera de política), la
 * reserva secuencial `bookSeries` (el CONFLICT de una ocurrencia no tumba la
 * serie), el dry-run `previewSeries` y `suggestVisitType`/`overbookingStatus`.
 *
 * Los mocks distinguen tablas por forma (`from(table)`) y consumen las
 * lecturas de `appointment` en orden, igual que el flujo real las emite
 * (primero cruce del paciente, luego agenda del profesional, luego conteo).
 */
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
import * as notificationsEnqueue from "../notifications/enqueue";
import {
  createAuthorizationAwareDb,
  physicianActorForTests,
} from "../test-utils";
import { appRouter } from "./index";

interface SeriesClient {
  appointments: {
    bookSeries(input: unknown): Promise<unknown>;
    create(input: unknown): Promise<unknown>;
    update(input: unknown): Promise<unknown>;
  };
  scheduling: {
    overbookingStatus(input: unknown): Promise<unknown>;
    previewSeries(input: unknown): Promise<unknown>;
    suggestVisitType(input: unknown): Promise<unknown>;
  };
}

const session = {
  user: {
    email: "clinician@example.com",
    id: "clinician-id",
    name: "Clinician",
  },
};

const testOrganizationId = "test-organization-id";

function tableKind(table: unknown): string {
  if (typeof table !== "object" || table === null) {
    return "";
  }
  const record = table as Record<string, unknown>;
  if ("scheduledAt" in record && "patientId" in record) {
    return "appointment";
  }
  if ("weekday" in record && "startMinute" in record) {
    return "practitioner_schedule";
  }
  if ("startsAt" in record && "endsAt" in record) {
    return "schedule_block";
  }
  return "";
}

function projectionKeys(projection: unknown): string[] {
  if (typeof projection !== "object" || projection === null) {
    return [];
  }
  return Object.keys(projection);
}

const baseAppointmentRow = {
  cancelledAt: null,
  cancelledReason: null,
  createdAt: new Date("2096-01-01T00:00:00.000Z"),
  createdBy: "clinician-id",
  checkedInAt: null,
  durationMinutes: 30,
  encounterId: null,
  id: "appointment-id",
  isOverbook: 0,
  notes: null,
  patientId: "patient-id",
  practitionerId: "practitioner-id",
  reason: "Consulta general",
  scheduledAt: new Date("2096-04-25T10:00:00.000Z"),
  seriesId: null,
  seriesIndex: null,
  serviceUnitId: null,
  siteId: "site-id",
  status: "scheduled",
  typeId: null,
  visitType: null,
  updatedAt: new Date("2096-01-01T00:00:00.000Z"),
};

interface BusinessConfig {
  /** Devoluciones secuenciales para `select().from(appointment)` sin conteo. */
  appointmentBatches?: unknown[][];
  blockRows?: unknown[];
  countValue?: number;
  /** Conteos secuenciales (pre-conteo, post-recuento, …); si se agota, `countValue`. */
  countValues?: number[];
  scheduleRows?: unknown[];
}

function coveringScheduleRows(
  limit = 2,
  specialtyCode: string | null = null
): unknown[] {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    bufferMinutes: 0,
    effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
    effectiveTo: null,
    endMinute: 720,
    overbookingLimitPerDay: limit,
    serviceUnitId: null,
    slotMinutes: 30,
    specialtyCode,
    startMinute: 480,
    weekday,
  }));
}

function createBusinessDb(config: BusinessConfig): {
  capturedInserts: unknown[];
  capturedUpdates: unknown[];
  db: Context["db"];
} {
  const capturedInserts: unknown[] = [];
  const capturedUpdates: unknown[] = [];
  const appointmentBatches = [...(config.appointmentBatches ?? [])];
  const countValues = [...(config.countValues ?? [])];

  const businessSelect = mock((projection?: unknown) => ({
    from: mock((table: unknown) => {
      const kind = tableKind(table);
      const keys = projectionKeys(projection);
      let rows: unknown[] = [];
      if (kind === "appointment" && keys.includes("value")) {
        const value =
          countValues.length > 0
            ? countValues.shift()
            : (config.countValue ?? 0);
        rows = [{ value }];
      } else if (kind === "appointment") {
        rows = appointmentBatches.shift() ?? [];
      } else if (kind === "practitioner_schedule") {
        rows = config.scheduleRows ?? [];
      } else if (kind === "schedule_block") {
        rows = config.blockRows ?? [];
      }
      const result = Promise.resolve(rows);
      return {
        where: mock(() =>
          Object.assign(result, {
            limit: () => Promise.resolve(rows),
            orderBy: () => ({ limit: () => Promise.resolve(rows) }),
          })
        ),
      };
    }),
  }));

  const values = mock((payload: unknown) => {
    capturedInserts.push(payload);
    const row = {
      ...baseAppointmentRow,
      ...(payload as Record<string, unknown>),
    };
    return { returning: mock(async () => [row]) };
  });
  const insert = mock(() => ({ values }));
  const update = mock(() => ({
    set: mock((payload: unknown) => {
      capturedUpdates.push(payload);
      const row = {
        ...baseAppointmentRow,
        ...(payload as Record<string, unknown>),
      };
      return {
        where: mock(() => ({ returning: mock(async () => [row]) })),
      };
    }),
  }));

  const db = createAuthorizationAwareDb(
    { insert, select: businessSelect, update },
    {
      careLinks: [{ organizationId: testOrganizationId, siteId: "site-id" }],
      patientId: "patient-id",
      siteId: "site-id",
      siteOrganizationId: testOrganizationId,
    }
  );
  // Passthrough transaccional: los handlers corren dentro de `db.transaction`.
  const transactional = {
    ...db,
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  } as unknown as Context["db"];
  return { capturedInserts, capturedUpdates, db: transactional };
}

function createSeriesClient(db: Context["db"]): SeriesClient {
  return createRouterClient(appRouter, {
    context: {
      auth: { api: {} },
      db,
      headers: new Headers(),
      session,
      actor: physicianActorForTests(session.user.id),
    } as unknown as Context,
  }) as unknown as SeriesClient;
}

function conflictData(error: unknown): {
  issues?: Array<{ code: string; message: string }>;
  overbooking?: { reason?: string };
} {
  return (error as ORPCError<"CONFLICT", unknown>).data as {
    issues?: Array<{ code: string; message: string }>;
    overbooking?: { reason?: string };
  };
}

const bookedAt = (iso: string) => new Date(iso);

/*
 * Los avisos son efectos laterales del router; con la DB mockeada se espían
 * para no meter ruido en stderr (patrón de `appointments.test.ts`).
 */
const notificationSpies: ReturnType<typeof spyOn>[] = [];
afterEach(() => {
  for (const restore of notificationSpies.splice(0)) {
    restore.mockRestore();
  }
});

function mockNotifications() {
  notificationSpies.push(
    spyOn(notificationsEnqueue, "enqueueNotificationSafe").mockResolvedValue(
      null
    )
  );
}

/**
 * La auditoría es fire-and-forget (`recordAuditEventSafe` no se espera): un
 * macrotask drena la cadena de microtasks para poder asertar la fila.
 */
async function flushAudit(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Fila de cita entre los inserts capturados (la auditoría también cae ahí). */
function appointmentPayload(inserts: unknown[]): Record<string, unknown> {
  const found = inserts.find(
    (row) => typeof row === "object" && row !== null && "scheduledAt" in row
  ) as Record<string, unknown> | undefined;
  if (!found) {
    throw new Error("Expected an appointment insert payload");
  }
  return found;
}

/** Fila de auditoría `appointment.override` en `denied`, si ya cayó. */
function overrideDenialAudit(inserts: unknown[]): {
  reasonCode?: unknown;
  resultCode?: unknown;
} | null {
  const found = inserts.find(
    (row) =>
      typeof row === "object" &&
      row !== null &&
      (row as Record<string, unknown>).actionCode === "appointment.override" &&
      (row as Record<string, unknown>).resultCode === "denied"
  ) as { reasonCode?: unknown; resultCode?: unknown } | undefined;
  return found ?? null;
}

function existingAppointmentRow(
  at: Date,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    ...baseAppointmentRow,
    durationMinutes: 30,
    encounterId: null,
    id: "appointment-id",
    isOverbook: 0,
    patientId: "patient-id",
    practitionerId: "practitioner-id",
    scheduledAt: at,
    siteId: "site-id",
    status: "scheduled",
    ...overrides,
  };
}

describe("sobrecupo integrado en appointments.create (vía override)", () => {
  test("override sobre cupo ocupado dentro de jornada crea con isOverbook=1 y notas intactas", async () => {
    const at = bookedAt("2096-04-25T10:00:00.000Z");
    const { capturedInserts, db } = createBusinessDb({
      appointmentBatches: [
        [],
        [
          {
            durationMinutes: 30,
            reason: "Ocupada",
            scheduledAt: new Date(at.getTime() + 5 * 60_000),
          },
        ],
      ],
      countValue: 0,
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);
    mockNotifications();

    const result = (await client.appointments.create({
      durationMinutes: 30,
      override: true,
      overrideReason: "Urgencia hipertensiva",
      patientId: "patient-id",
      practitionerId: "practitioner-id",
      reason: "Urgencia",
      scheduledAt: at.toISOString(),
      siteId: "site-id",
    })) as { id: string };

    expect(typeof result.id).toBe("string");
    const inserted = appointmentPayload(capturedInserts);
    expect(inserted.isOverbook).toBe(1);
    // Sin marca en notas: el motivo del sobrecupo vive en la auditoría.
    expect(inserted.notes ?? "").not.toContain("Sobrecupo:");
  });

  test("notas con 'Sobrecupo:' forjado a mano no cuentan como sobrecupo", async () => {
    const at = bookedAt("2096-04-25T10:00:00.000Z");
    const { capturedInserts, db } = createBusinessDb({
      appointmentBatches: [[], []],
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);
    mockNotifications();

    await client.appointments.create({
      durationMinutes: 30,
      notes: "Sobrecupo: forjado a mano",
      patientId: "patient-id",
      practitionerId: "practitioner-id",
      reason: "Control",
      scheduledAt: at.toISOString(),
      siteId: "site-id",
    });

    const inserted = appointmentPayload(capturedInserts);
    expect(inserted.isOverbook).toBe(0);
    // El texto se guarda tal cual: el conteo filtra por columna, no por notas.
    expect(inserted.notes).toBe("Sobrecupo: forjado a mano");
  });

  test("tope alcanzado rechaza con CONFLICT accionable (2 de 2) y audita la denegación", async () => {
    const at = bookedAt("2096-04-25T10:00:00.000Z");
    const { capturedInserts, db } = createBusinessDb({
      appointmentBatches: [
        [],
        [
          {
            durationMinutes: 30,
            reason: "Ocupada",
            scheduledAt: new Date(at.getTime() + 5 * 60_000),
          },
        ],
      ],
      countValue: 2,
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);
    mockNotifications();

    try {
      await client.appointments.create({
        durationMinutes: 30,
        override: true,
        overrideReason: "Intento de más",
        patientId: "patient-id",
        practitionerId: "practitioner-id",
        reason: "Urgencia",
        scheduledAt: at.toISOString(),
        siteId: "site-id",
      });
      throw new Error("Expected create to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
      expect((error as Error).message).toContain("2 de 2");
      const data = conflictData(error) as {
        issues?: Array<{ code: string; message: string }>;
        overbooking?: {
          existingOverbookingsToday?: number;
          maxPerDay?: number;
          reason?: string;
        };
      };
      expect(data.overbooking?.reason).toBe("daily_cap_reached");
      expect(data.overbooking?.existingOverbookingsToday).toBe(2);
      expect(data.overbooking?.maxPerDay).toBe(2);
      expect(
        capturedInserts.filter(
          (row) =>
            typeof row === "object" && row !== null && "scheduledAt" in row
        )
      ).toHaveLength(0);
    }

    await flushAudit();
    const denial = overrideDenialAudit(capturedInserts);
    expect(denial?.resultCode).toBe("denied");
    expect(denial?.reasonCode).toBe("daily_cap_reached");
  });

  test("el recuento post-insert aborta si otro mostrador consumió el tope en medio", async () => {
    const at = bookedAt("2096-04-25T10:00:00.000Z");
    const { db } = createBusinessDb({
      appointmentBatches: [
        [],
        [
          {
            durationMinutes: 30,
            reason: "Ocupada",
            scheduledAt: new Date(at.getTime() + 5 * 60_000),
          },
        ],
      ],
      // Pre-conteo 1 de 2 (pasa la política), post-recuento 3 de 2 (carrera):
      // la tx aborta con el mismo CONFLICT que el tope alcanzado.
      countValues: [1, 3],
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);
    mockNotifications();

    try {
      await client.appointments.create({
        durationMinutes: 30,
        override: true,
        overrideReason: "Carrera entre mostradores",
        patientId: "patient-id",
        practitionerId: "practitioner-id",
        reason: "Urgencia",
        scheduledAt: at.toISOString(),
        siteId: "site-id",
      });
      throw new Error("Expected create to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
      const data = conflictData(error) as {
        overbooking?: {
          existingOverbookingsToday?: number;
          maxPerDay?: number;
          reason?: string;
        };
      };
      expect(data.overbooking?.reason).toBe("daily_cap_reached");
      expect(data.overbooking?.existingOverbookingsToday).toBe(3);
      expect(data.overbooking?.maxPerDay).toBe(2);
    }
  });

  test("bloqueo vigente rechaza aunque haya override (no sobre bloqueo)", async () => {
    const at = bookedAt("2096-04-25T10:00:00.000Z");
    const { capturedInserts, db } = createBusinessDb({
      appointmentBatches: [[], []],
      blockRows: [
        {
          endsAt: new Date(at.getTime() + 60 * 60_000),
          reason: "Vacaciones",
          startsAt: new Date(at.getTime() - 60 * 60_000),
        },
      ],
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);
    mockNotifications();

    try {
      await client.appointments.create({
        durationMinutes: 30,
        override: true,
        overrideReason: "Forzar en vacaciones",
        patientId: "patient-id",
        practitionerId: "practitioner-id",
        reason: "Urgencia",
        scheduledAt: at.toISOString(),
        siteId: "site-id",
      });
      throw new Error("Expected create to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
      expect(conflictData(error).overbooking?.reason).toBe(
        "practitioner_blocked"
      );
      expect(capturedInserts).toHaveLength(0);
    }
  });

  test("cruce del paciente rechaza incluso con override (nunca duplicar)", async () => {
    const at = bookedAt("2096-04-25T10:00:00.000Z");
    const { capturedInserts, db } = createBusinessDb({
      appointmentBatches: [
        [
          {
            durationMinutes: 30,
            scheduledAt: new Date(at.getTime() + 5 * 60_000),
          },
        ],
      ],
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);
    mockNotifications();

    try {
      await client.appointments.create({
        durationMinutes: 30,
        override: true,
        overrideReason: "Duplicar a propósito",
        patientId: "patient-id",
        practitionerId: "practitioner-id",
        reason: "Duplicada",
        scheduledAt: at.toISOString(),
        siteId: "site-id",
      });
      throw new Error("Expected create to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
      expect(conflictData(error).overbooking?.reason).toBe("patient_overlap");
      expect(capturedInserts).toHaveLength(0);
    }
  });

  test("hora extendida sin parrilla con override permite sin consumir tope", async () => {
    const at = bookedAt("2096-04-25T10:00:00.000Z");
    const { capturedInserts, db } = createBusinessDb({
      appointmentBatches: [[], []],
      scheduleRows: [],
    });
    const client = createSeriesClient(db);
    mockNotifications();

    await client.appointments.create({
      durationMinutes: 30,
      override: true,
      overrideReason: "Jornada extendida autorizada",
      patientId: "patient-id",
      practitionerId: "practitioner-id",
      reason: "Hora extra",
      scheduledAt: at.toISOString(),
      siteId: "site-id",
    });

    const inserted = appointmentPayload(capturedInserts);
    expect(inserted.isOverbook).toBe(0);
  });

  test("parrilla con tope 0 cierra el sobrecupo (schedule_forbids)", async () => {
    const at = bookedAt("2096-04-25T10:00:00.000Z");
    const { capturedInserts, db } = createBusinessDb({
      appointmentBatches: [
        [],
        [
          {
            durationMinutes: 30,
            reason: "Ocupada",
            scheduledAt: new Date(at.getTime() + 5 * 60_000),
          },
        ],
      ],
      countValue: 0,
      scheduleRows: coveringScheduleRows(0),
    });
    const client = createSeriesClient(db);
    mockNotifications();

    try {
      await client.appointments.create({
        durationMinutes: 30,
        override: true,
        overrideReason: "Quirófano físico",
        patientId: "patient-id",
        practitionerId: "practitioner-id",
        reason: "Urgencia",
        scheduledAt: at.toISOString(),
        siteId: "site-id",
      });
      throw new Error("Expected create to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect(conflictData(error).overbooking?.reason).toBe("schedule_forbids");
      expect(capturedInserts).toHaveLength(0);
    }
  });
});

describe("appointments.update con override (misma política que create)", () => {
  test("reprogramar con override sobre bloqueo → CONFLICT sin tocar la cita", async () => {
    const from = bookedAt("2096-04-25T10:00:00.000Z");
    const to = bookedAt("2096-04-25T10:30:00.000Z");
    const { capturedUpdates, db } = createBusinessDb({
      appointmentBatches: [[existingAppointmentRow(from)], [], []],
      blockRows: [
        {
          endsAt: new Date(to.getTime() + 30 * 60_000),
          reason: "Vacaciones",
          startsAt: new Date(to.getTime() - 30 * 60_000),
        },
      ],
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);
    mockNotifications();

    try {
      await client.appointments.update({
        id: "appointment-id",
        override: true,
        overrideReason: "Forzar en vacaciones",
        scheduledAt: to.toISOString(),
      });
      throw new Error("Expected update to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
      expect(conflictData(error).overbooking?.reason).toBe(
        "practitioner_blocked"
      );
      expect(capturedUpdates).toHaveLength(0);
    }
  });

  test("reprogramar con override sobre tope lleno → CONFLICT con {existing, tope}", async () => {
    const from = bookedAt("2096-04-25T10:00:00.000Z");
    const to = bookedAt("2096-04-25T10:30:00.000Z");
    const { capturedUpdates, db } = createBusinessDb({
      appointmentBatches: [
        [existingAppointmentRow(from)],
        [],
        [
          {
            durationMinutes: 30,
            reason: "Ocupada",
            scheduledAt: new Date(to.getTime() + 5 * 60_000),
          },
        ],
      ],
      countValue: 2,
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);
    mockNotifications();

    try {
      await client.appointments.update({
        id: "appointment-id",
        override: true,
        overrideReason: "Intento de más",
        scheduledAt: to.toISOString(),
      });
      throw new Error("Expected update to reject with CONFLICT");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
      const data = conflictData(error) as {
        overbooking?: {
          existingOverbookingsToday?: number;
          maxPerDay?: number;
          reason?: string;
        };
      };
      expect(data.overbooking?.reason).toBe("daily_cap_reached");
      expect(data.overbooking?.existingOverbookingsToday).toBe(2);
      expect(data.overbooking?.maxPerDay).toBe(2);
      expect(capturedUpdates).toHaveLength(0);
    }
  });

  test("reprogramar con override y tope libre fija isOverbook=1", async () => {
    const from = bookedAt("2096-04-25T10:00:00.000Z");
    const to = bookedAt("2096-04-25T10:30:00.000Z");
    const { capturedUpdates, db } = createBusinessDb({
      appointmentBatches: [
        [existingAppointmentRow(from)],
        [],
        [
          {
            durationMinutes: 30,
            reason: "Ocupada",
            scheduledAt: new Date(to.getTime() + 5 * 60_000),
          },
        ],
      ],
      countValue: 0,
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);
    mockNotifications();

    const result = (await client.appointments.update({
      id: "appointment-id",
      override: true,
      overrideReason: "Urgencia",
      scheduledAt: to.toISOString(),
    })) as { isOverbook: number };

    expect(result.isOverbook).toBe(1);
    // Dos updates: la cita y la anulación de sus avisos pendientes
    // (`cancelPendingNotificationsSafe`, efecto real no mockeado aquí).
    const appointmentUpdate = capturedUpdates.find(
      (payload) =>
        typeof payload === "object" &&
        payload !== null &&
        "scheduledAt" in payload
    ) as { isOverbook?: number } | undefined;
    expect(appointmentUpdate?.isOverbook).toBe(1);
  });

  test("borrar las notas no altera el flag de sobrecupo", async () => {
    const from = bookedAt("2096-04-25T10:00:00.000Z");
    const { capturedUpdates, db } = createBusinessDb({
      appointmentBatches: [[existingAppointmentRow(from, { isOverbook: 1 })]],
    });
    const client = createSeriesClient(db);
    mockNotifications();

    await client.appointments.update({ id: "appointment-id", notes: null });

    expect(capturedUpdates).toHaveLength(1);
    const payload = capturedUpdates.at(0) as Record<string, unknown>;
    expect(payload.notes).toBeNull();
    // El flag no viene del cliente: el update no lo toca y la columna se conserva.
    expect("isOverbook" in payload).toBe(false);
  });

  test("visitType se congela con atención vinculada o fuera de scheduled/confirmed", async () => {
    const from = bookedAt("2096-04-25T10:00:00.000Z");
    for (const existing of [
      existingAppointmentRow(from, { encounterId: "encounter-id" }),
      existingAppointmentRow(from, { status: "checked-in" }),
    ]) {
      const { capturedUpdates, db } = createBusinessDb({
        appointmentBatches: [[existing]],
      });
      const client = createSeriesClient(db);
      mockNotifications();

      try {
        await client.appointments.update({
          id: "appointment-id",
          visitType: "follow_up",
        });
        throw new Error("Expected update to reject with BAD_REQUEST");
      } catch (error) {
        expect(error).toBeInstanceOf(ORPCError);
        expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
          "BAD_REQUEST"
        );
        expect(capturedUpdates).toHaveLength(0);
      }
    }
  });

  test("visitType sí se puede fijar en una cita programada sin atención", async () => {
    const from = bookedAt("2096-04-25T10:00:00.000Z");
    const { db } = createBusinessDb({
      appointmentBatches: [[existingAppointmentRow(from)]],
    });
    const client = createSeriesClient(db);
    mockNotifications();

    const result = (await client.appointments.update({
      id: "appointment-id",
      visitType: "follow_up",
    })) as { visitType: string | null };

    expect(result.visitType).toBe("follow_up");
  });
});

describe("previewSeries (dry-run por ocurrencia)", () => {
  test("marca verde/ámbar por fecha y resume 2 de 3", async () => {
    const first = bookedAt("2096-04-07T10:00:00.000Z");
    const second = bookedAt("2096-05-07T10:00:00.000Z");
    const { db } = createBusinessDb({
      appointmentBatches: [
        [],
        [],
        [],
        [
          {
            durationMinutes: 30,
            reason: "Ocupada",
            scheduledAt: new Date(second.getTime() + 5 * 60_000),
          },
        ],
        [],
        [],
      ],
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);

    const result = (await client.scheduling.previewSeries({
      cadence: "monthly",
      durationMinutes: 30,
      occurrences: 3,
      patientId: "patient-id",
      practitionerId: "practitioner-id",
      siteId: "site-id",
      startAt: first.toISOString(),
    })) as {
      matched: number;
      occurrences: Array<{
        available: boolean;
        issues: Array<{ code: string; message: string }>;
        seriesIndex: number;
      }>;
      summary: string;
      unmatched: number;
    };

    expect(result.matched).toBe(2);
    expect(result.unmatched).toBe(1);
    expect(result.occurrences.map((row) => row.available)).toEqual([
      true,
      false,
      true,
    ]);
    const blocked = result.occurrences[1]?.issues ?? [];
    expect(blocked.some((issue) => issue.code === "overlap")).toBe(true);
    // Sanitizado: código + mensaje genérico, sin el motivo de la cita ajena.
    for (const issue of blocked) {
      expect(issue.message).not.toContain("Ocupada");
    }
    expect(blocked).toContainEqual({
      code: "overlap",
      message: "Esa franja ya está ocupada.",
    });
    expect(result.summary).toContain("2 de 3");
  });
});

describe("bookSeries (reserva secuencial)", () => {
  test("el CONFLICT de una ocurrencia no tumba la serie; seriesId común", async () => {
    const first = bookedAt("2096-04-07T10:00:00.000Z");
    const second = bookedAt("2096-05-07T10:00:00.000Z");
    const { capturedInserts, db } = createBusinessDb({
      appointmentBatches: [
        [],
        [],
        [],
        [
          {
            durationMinutes: 30,
            reason: "Ocupada",
            scheduledAt: new Date(second.getTime() + 5 * 60_000),
          },
        ],
        [],
        [],
      ],
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);
    mockNotifications();

    const result = (await client.appointments.bookSeries({
      cadence: "monthly",
      durationMinutes: 30,
      occurrences: 3,
      patientId: "patient-id",
      practitionerId: "practitioner-id",
      reason: "Control mensual",
      siteId: "site-id",
      startAt: first.toISOString(),
      visitType: "follow_up",
    })) as {
      booked: Array<{ appointmentId: string; seriesIndex: number }>;
      createdCount: number;
      failed: Array<{
        issues: Array<{ code: string; message: string }>;
        message: string;
        seriesIndex: number;
      }>;
      failedCount: number;
      seriesId: string;
      summary: string;
    };

    expect(result.createdCount).toBe(2);
    expect(result.failedCount).toBe(1);
    expect(result.failed.at(0)?.seriesIndex).toBe(2);
    expect(result.failed.at(0)?.message.length ?? 0).toBeGreaterThan(0);
    // La ocurrencia fallida también sale sanitizada (sin PHI de otros pacientes).
    expect(result.failed.at(0)?.issues).toContainEqual({
      code: "overlap",
      message: "Esa franja ya está ocupada.",
    });
    expect(result.summary).toContain("2 de 3");

    expect(capturedInserts).toHaveLength(2);
    const seriesIds = new Set(
      capturedInserts.map((row) => (row as { seriesId?: string }).seriesId)
    );
    expect(seriesIds.size).toBe(1);
    expect([...seriesIds].at(0)).toBe(result.seriesId);
    expect(
      capturedInserts.map(
        (row) => (row as { seriesIndex?: number }).seriesIndex
      )
    ).toEqual([1, 3]);
    for (const row of capturedInserts) {
      expect((row as { visitType?: string }).visitType).toBe("follow_up");
    }
  });
});

describe("suggestVisitType", () => {
  test("atención reciente en la especialidad sugiere control con motivo", async () => {
    const historyAt = new Date("2026-07-10T10:00:00.000Z");
    const businessSelect = mock((projection?: unknown) => ({
      from: mock((table: unknown) => {
        const kind = tableKind(table);
        const keys = projectionKeys(projection);
        let rows: unknown[] = [];
        if (
          kind === "practitioner_schedule" &&
          keys.includes("specialtyName") &&
          keys.length === 1
        ) {
          rows = [{ specialtyName: "Medicina General" }];
        } else if (kind === "appointment") {
          rows = [
            {
              durationMinutes: 30,
              practitionerId: "practitioner-id",
              scheduledAt: historyAt,
              siteId: "site-id",
            },
          ];
        } else if (kind === "practitioner_schedule") {
          rows = coveringScheduleRows(2, "MEDGEN");
        }
        const result = Promise.resolve(rows);
        return {
          where: mock(() =>
            Object.assign(result, {
              limit: () => Promise.resolve(rows),
              orderBy: () => ({ limit: () => Promise.resolve(rows) }),
            })
          ),
        };
      }),
    }));
    const values = mock((payload: unknown) => ({
      returning: mock(async () => [
        { ...baseAppointmentRow, ...(payload as object) },
      ]),
    }));
    const db = createAuthorizationAwareDb(
      {
        insert: mock(() => ({ values })),
        select: businessSelect,
        update: mock(),
      },
      {
        careLinks: [{ organizationId: testOrganizationId, siteId: "site-id" }],
        patientId: "patient-id",
        siteId: "site-id",
        siteOrganizationId: testOrganizationId,
      }
    ) as unknown as Context["db"];
    const client = createSeriesClient(db);

    const result = (await client.scheduling.suggestVisitType({
      patientId: "patient-id",
      siteId: "site-id",
      specialtyCode: "MEDGEN",
    })) as {
      monthsSinceLastVisit: number | null;
      reason: string;
      specialtyCode: string | null;
      specialtyName: string | null;
      visitType: string;
    };

    expect(result.visitType).toBe("follow_up");
    expect(result.reason.length).toBeGreaterThan(20);
    expect(result.specialtyCode).toBe("MEDGEN");
    expect(result.specialtyName).toBe("Medicina General");
    expect(result.monthsSinceLastVisit).not.toBeNull();
  });

  test("sin historial en la especialidad sugiere primera vez", async () => {
    const { db } = createBusinessDb({
      appointmentBatches: [[]],
      scheduleRows: [],
    });
    const client = createSeriesClient(db);

    const result = (await client.scheduling.suggestVisitType({
      patientId: "patient-id",
      specialtyCode: "DERMAT",
    })) as { lastVisitAt: null; reason: string; visitType: string };

    expect(result.visitType).toBe("first_time");
    expect(result.lastVisitAt).toBeNull();
    expect(result.reason.length).toBeGreaterThan(20);
  });
});

describe("overbookingStatus", () => {
  test("devuelve tope y conteo del día sin PHI", async () => {
    const { db } = createBusinessDb({
      countValue: 1,
      scheduleRows: coveringScheduleRows(2),
    });
    const client = createSeriesClient(db);

    const result = (await client.scheduling.overbookingStatus({
      date: "2096-04-25T00:00:00.000Z",
      practitionerId: "practitioner-id",
      siteId: "site-id",
    })) as {
      allowsOverbooking: boolean;
      existingOverbookingsToday: number;
      maxPerDay: number | null;
      remaining: number | null;
      scheduleExists: boolean;
    };

    expect(result.scheduleExists).toBe(true);
    expect(result.maxPerDay).toBe(2);
    expect(result.existingOverbookingsToday).toBe(1);
    expect(result.remaining).toBe(1);
    expect(result.allowsOverbooking).toBe(true);
  });

  test("sin jornada informa que no hay sobrecupo que abrir", async () => {
    const { db } = createBusinessDb({ scheduleRows: [] });
    const client = createSeriesClient(db);

    const result = (await client.scheduling.overbookingStatus({
      date: "2096-04-25T00:00:00.000Z",
      practitionerId: "practitioner-id",
      siteId: "site-id",
    })) as { maxPerDay: number | null; scheduleExists: boolean };

    expect(result.scheduleExists).toBe(false);
    expect(result.maxPerDay).toBeNull();
  });
});
