import { describe, expect, mock, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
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
    checkConflicts(input: unknown): Promise<unknown>;
    create(input: unknown): Promise<unknown>;
    get(input: unknown): Promise<unknown>;
    list(input: unknown): Promise<unknown>;
    update(input: unknown): Promise<unknown>;
  };
}

interface MockDb {
  insert: ReturnType<typeof mock>;
  select: ReturnType<typeof mock>;
  selectDistinct?: ReturnType<typeof mock>;
  transaction?: ReturnType<typeof mock>;
  update: ReturnType<typeof mock>;
}

interface MockWithCalls {
  mock: {
    calls: unknown[][];
  };
}

interface SqlLike {
  columnType?: string;
  name?: string;
  queryChunks?: unknown[];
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
  durationMinutes: 30,
  encounterId: null,
  id: "appointment-id",
  notes: null,
  patientId: "patient-id",
  practitionerId: "practitioner-id",
  reason: "Consulta general",
  scheduledAt: new Date("2026-04-25T10:00:00.000Z"),
  serviceUnitId: null,
  seriesId: null,
  seriesIndex: null,
  siteId: "site-id",
  status: "scheduled",
  updatedAt: new Date("2026-04-24T00:00:00.000Z"),
  visitType: null,
  bookingOrigin: "grid",
  extemporaneousReason: null,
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

/**
 * La cancelación consulta el cupo que ocupaba la cita (con su parrilla) y las
 * excepciones que pudieran bloquear la franja, para decidir si el cupo vuelve
 * al público. `slotReleaseFixture` deja fijar ese escenario por prueba.
 */
let slotReleaseFixture: {
  blocked: boolean;
  slot: {
    leadMinutes: number | null;
    practitionerId: string;
    scheduleStatus: string | null;
    slotId: string;
    startAt: Date;
  } | null;
} = {
  blocked: false,
  slot: null,
};

function isSlotReleaseProjection(projection: unknown): boolean {
  return (
    !!projection &&
    typeof projection === "object" &&
    "scheduleStatus" in projection &&
    "leadMinutes" in projection
  );
}

/**
 * La barrida de citas del día que hace `decideBooking` para detectar cruces.
 *
 * Se reconoce por la proyección, igual que las demás: es la única que pide a la
 * vez el paciente, el profesional y la duración.
 */
function isSameDayScanProjection(projection: unknown): boolean {
  return (
    !!projection &&
    typeof projection === "object" &&
    "appointmentId" in projection &&
    "practitionerId" in projection &&
    "durationMinutes" in projection
  );
}

/**
 * La consulta que pregunta si hay un cupo publicado a esa hora exacta.
 *
 * Pide **solo** `slotId`: la liberacion de cupo al cancelar tambien lo pide,
 * pero acompañado del estado de la parrilla y la antelacion. Sin exigir que sea
 * el unico campo, este reconocedor se tragaba aquella consulta y las cuatro
 * pruebas de cancelacion devolvian el cupo equivocado.
 */
function isPublishedSlotProjection(projection: unknown): boolean {
  return (
    !!projection &&
    typeof projection === "object" &&
    Object.keys(projection).length === 1 &&
    "slotId" in projection
  );
}

/**
 * Qué encuentra la comprobación de reserva en cada prueba.
 *
 * Por defecto: ningún cruce y un cupo publicado, que es el caso normal — una
 * cita que sale de la parrilla y no necesita declarar nada.
 */
const bookingFixture: {
  clashes: {
    appointmentId: string;
    durationMinutes: number;
    patientId: string;
    practitionerId: string | null;
    scheduledAt: Date;
  }[];
  publishedSlot: boolean;
} = { clashes: [], publishedSlot: true };

function createSameDayScanSelect() {
  const where = mock(async () => bookingFixture.clashes);
  return { from: mock(() => ({ where })) };
}

function createPublishedSlotSelect() {
  const limit = mock(async () =>
    bookingFixture.publishedSlot ? [{ slotId: "slot-id" }] : []
  );
  const where = mock(() => ({ limit }));
  return { from: mock(() => ({ where })) };
}

function isBlockingExceptionProjection(projection: unknown): boolean {
  return (
    !!projection &&
    typeof projection === "object" &&
    "exceptionId" in projection
  );
}

function createSlotReleaseSelect() {
  const limit = mock(async () =>
    slotReleaseFixture.slot ? [slotReleaseFixture.slot] : []
  );
  const where = mock(() => ({ limit }));
  const leftJoin = mock(() => ({ where }));
  return { from: mock(() => ({ leftJoin, where })) };
}

function createBlockingExceptionSelect() {
  const limit = mock(async () =>
    slotReleaseFixture.blocked ? [{ exceptionId: "exception-id" }] : []
  );
  const where = mock(() => ({ limit }));
  return { from: mock(() => ({ where })) };
}

function withAuthorizationLookups(db: MockDb): MockDb {
  const businessSelect = db.select;
  const select = mock((projection?: unknown) => {
    if (isAuditChainProjection(projection)) {
      return createAuditChainSelect();
    }
    /*
      Antes que el de paciente a proposito: aquel reconoce cualquier proyeccion
      con `id`, asi que se tragaba estas dos y devolvia el stub equivocado.
    */
    if (isSameDayScanProjection(projection)) {
      return createSameDayScanSelect();
    }
    if (isPublishedSlotProjection(projection)) {
      return createPublishedSlotSelect();
    }
    if (isPatientLookupProjection(projection)) {
      return createPatientLookupSelect();
    }
    if (isSiteLookupProjection(projection)) {
      return createSiteLookupSelect();
    }
    if (isSlotReleaseProjection(projection)) {
      return createSlotReleaseSelect();
    }
    if (isBlockingExceptionProjection(projection)) {
      return createBlockingExceptionSelect();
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

function collectSqlColumnNames(value: unknown): string[] {
  const names: string[] = [];
  const visit = (chunk: unknown) => {
    if (!(typeof chunk === "object" && chunk !== null)) {
      return;
    }

    const sqlChunk = chunk as SqlLike;
    if (typeof sqlChunk.name === "string" && sqlChunk.columnType) {
      names.push(sqlChunk.name);
      return;
    }

    if (Array.isArray(sqlChunk.queryChunks)) {
      for (const child of sqlChunk.queryChunks) {
        visit(child);
      }
    }
  };

  visit(value);
  return names;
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

describe("appointmentsRouter", () => {
  test("creates an appointment with generated id and scheduled status", async () => {
    const returning = mock(async () => [appointmentRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const select = mock();
    const db = withAuthorizationLookups({
      insert: createAuditAwareInsert(insert),
      select,
      update: mock(),
    });
    const client = createAppointmentsClient(db);

    const result = await client.appointments.create({
      durationMinutes: 30,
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
    const appointmentOffset = mock(async () => [appointmentRecord]);
    const appointmentLimit = mock(() => ({ offset: appointmentOffset }));
    const orderBy = mock(() => ({ limit: appointmentLimit }));
    const appointmentWhere = mock(() => ({ orderBy }));
    const appointmentFrom = mock(() => ({ where: appointmentWhere }));

    const totalWhere = mock(async () => [{ value: 1 }]);
    const totalFrom = mock(() => ({ where: totalWhere }));

    const select = mock((projection?: unknown) => {
      if (projection) {
        return { from: totalFrom };
      }

      return { from: appointmentFrom };
    });
    const db = withAuthorizationLookups({
      insert: createAuditAwareInsert(),
      select,
      update: mock(),
    });
    const client = createAppointmentsClient(db);

    const fromDate = new Date("2026-04-24T00:00:00.000Z");
    const toDate = new Date("2026-04-30T23:59:59.999Z");

    const result = await client.appointments.list({
      fromDate: fromDate.toISOString(),
      limit: 10,
      offset: 0,
      patientId: "patient-id",
      practitionerId: "practitioner-id",
      sortBy: "scheduledAt",
      sortDirection: "asc",
      toDate: toDate.toISOString(),
    });

    expect(result).toEqual({
      appointments: [appointmentRecord],
      limit: 10,
      offset: 0,
      total: 1,
    });
    expect(appointmentLimit).toHaveBeenCalledWith(10);
    expect(appointmentOffset).toHaveBeenCalledWith(0);
    expect(totalWhere).toHaveBeenCalled();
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
    // La cancelación corre en transacción: cancela la cita y libera el cupo.
    const transaction = mock(
      async (run: (tx: { update: typeof update }) => Promise<unknown>) =>
        await run({ update })
    );
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      transaction,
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
    /*
     * Tres escrituras: la cita y su cupo dentro de la transacción, más la
     * anulación del recordatorio pendiente — mandarlo sería decirle al paciente
     * que asista a algo que ya no existe.
     */
    expect(update.mock.calls.length).toBe(3);
  });

  test("rejects cancelling when another user already changed the appointment", async () => {
    // El cliente envía el `updatedAt` que tenía a la vista; la fila en base
    // trae otro sello, así que la cancelación se rechaza en vez de pisar el
    // cambio ajeno (bloqueo optimista).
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
      await client.appointments.cancel({
        cancelledReason: "Cancelación con datos viejos",
        id: "appointment-id",
        expectedUpdatedAt: "2026-04-23T00:00:00.000Z",
      });
      throw new Error("Expected cancel to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"CONFLICT", unknown>).code).toBe("CONFLICT");
    }

    // Nada se escribió: la cita ajena queda intacta.
    expect(update).not.toHaveBeenCalled();
  });

  test("cancels when the expected version matches", async () => {
    const existingLimit = mock(async () => [appointmentRecord]);
    const existingWhere = mock(() => ({ limit: existingLimit }));
    const existingFrom = mock(() => ({ where: existingWhere }));
    const returning = mock(async () => [
      { ...appointmentRecord, status: "cancelled" },
    ]);
    const where = mock(() => ({ returning }));
    const set = mock(() => ({ where }));
    const update = mock(() => ({ set }));
    const transaction = mock(
      async (run: (tx: { update: typeof update }) => Promise<unknown>) =>
        await run({ update })
    );
    const db = withAuthorizationLookups({
      insert: mock(),
      select: mock(() => ({ from: existingFrom })),
      transaction,
      update,
    });
    const client = createAppointmentsClient(db);

    const result = await client.appointments.cancel({
      cancelledReason: "Paciente solicita reprogramar",
      id: "appointment-id",
      expectedUpdatedAt: appointmentRecord.updatedAt.toISOString(),
    });

    expect((result as { status: string }).status).toBe("cancelled");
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

  test("detects scheduling conflicts within patient scope", async () => {
    const existingAppointment = {
      ...appointmentRecord,
      durationMinutes: 45,
      scheduledAt: new Date("2026-04-25T10:15:00.000Z"),
    };
    const existingResult = mock(async () => [existingAppointment]);
    const existingWhere = mock(() => existingResult());
    const existingFrom = mock(() => ({ where: existingWhere }));
    const select = mock(() => ({ from: existingFrom }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select,
      update: mock(),
    });
    const client = createAppointmentsClient(db);

    const result = await client.appointments.checkConflicts({
      durationMinutes: 30,
      patientId: "patient-id",
      practitionerId: "practitioner-id",
      scheduledAt: "2026-04-25T10:00:00.000Z",
    });

    expect((result as { hasConflict: boolean }).hasConflict).toBe(true);
    expect(
      (result as { conflicts: unknown[] }).conflicts.length
    ).toBeGreaterThan(0);
  });

  test("checks practitioner conflicts by site when patient and site are provided", async () => {
    const existingAppointment = {
      ...appointmentRecord,
      durationMinutes: 45,
      patientId: "other-patient-id",
      scheduledAt: new Date("2026-04-25T10:15:00.000Z"),
      siteId: "site-id",
    };
    const existingResult = mock(async () => [existingAppointment]);
    const existingWhere = mock(() => existingResult());
    const existingFrom = mock(() => ({ where: existingWhere }));
    const select = mock(() => ({ from: existingFrom }));
    const db = withAuthorizationLookups({
      insert: mock(),
      select,
      update: mock(),
    });
    const client = createAppointmentsClient(db);

    const result = await client.appointments.checkConflicts({
      durationMinutes: 30,
      patientId: "patient-id",
      practitionerId: "practitioner-id",
      scheduledAt: "2026-04-25T10:00:00.000Z",
      siteId: "site-id",
    });

    const whereCondition = existingWhere.mock.calls.at(0)?.at(0);
    const columnNames = collectSqlColumnNames(whereCondition);

    expect((result as { hasConflict: boolean }).hasConflict).toBe(true);
    expect(columnNames).toContain("site_id");
    expect(columnNames).not.toContain("patient_id");
  });

  test("checkConflicts requires patientId or siteId", async () => {
    const db = {
      insert: mock(),
      select: mock(),
      update: mock(),
    };
    const client = createAppointmentsClient(db);

    try {
      await client.appointments.checkConflicts({
        durationMinutes: 30,
        practitionerId: "practitioner-id",
        scheduledAt: "2026-04-25T10:00:00.000Z",
      });
      throw new Error("Expected checkConflicts to reject unscoped input");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  /**
   * Cancelar libera el cupo, pero solo si de verdad alguien puede tomarlo. Se
   * comprueba el `status` con el que queda el cupo dentro de la transacción:
   * `available` lo devuelve a la bolsa, `closed` lo retira.
   */
  describe("liberación del cupo al cancelar", () => {
    function createCancelDb() {
      const existingLimit = mock(async () => [appointmentRecord]);
      const existingWhere = mock(() => ({ limit: existingLimit }));
      const existingFrom = mock(() => ({ where: existingWhere }));

      const returning = mock(async () => [
        { ...appointmentRecord, status: "cancelled" },
      ]);
      const slotWhere = mock(async () => undefined);
      const appointmentWhere = mock(() => ({ returning }));

      let call = 0;
      const set = mock(() => {
        call++;
        return call === 1 ? { where: appointmentWhere } : { where: slotWhere };
      });
      const update = mock(() => ({ set }));
      const transaction = mock(
        async (run: (tx: { update: typeof update }) => Promise<unknown>) =>
          await run({ update })
      );

      return {
        db: withAuthorizationLookups({
          insert: mock(),
          select: mock(() => ({ from: existingFrom })),
          transaction,
          update,
        }),
        set,
      };
    }

    function slotStatusFrom(set: ReturnType<typeof mock>): string | undefined {
      const segundo = (
        set as unknown as { mock: { calls: unknown[][] } }
      ).mock.calls
        .at(1)
        ?.at(0) as { status?: string } | undefined;
      return segundo?.status;
    }

    const enMinutos = (minutes: number) =>
      new Date(Date.now() + minutes * 60_000);

    test("republica el cupo si faltan más de dos horas", async () => {
      slotReleaseFixture = {
        blocked: false,
        slot: {
          leadMinutes: 120,
          practitionerId: "practitioner-id",
          scheduleStatus: "active",
          slotId: "slot-id",
          startAt: enMinutos(300),
        },
      };
      const { db, set } = createCancelDb();

      const result = await createAppointmentsClient(db).appointments.cancel({
        cancelledReason: "El paciente reprogramó",
        id: "appointment-id",
      });

      expect(slotStatusFrom(set)).toBe("available");
      expect(
        (result as { slotRelease: { action: string } }).slotRelease.action
      ).toBe("republish");
    });

    test("retira el cupo en una cancelación de última hora", async () => {
      slotReleaseFixture = {
        blocked: false,
        slot: {
          leadMinutes: 120,
          practitionerId: "practitioner-id",
          scheduleStatus: "active",
          slotId: "slot-id",
          startAt: enMinutos(20),
        },
      };
      const { db, set } = createCancelDb();

      const result = await createAppointmentsClient(db).appointments.cancel({
        cancelledReason: "El paciente no puede venir",
        id: "appointment-id",
      });

      expect(slotStatusFrom(set)).toBe("closed");
      const release = (result as { slotRelease: { reason: string } })
        .slotRelease;
      expect(release.reason).toBe("too_close");
    });

    test("retira el cupo si el profesional tiene la franja bloqueada", async () => {
      slotReleaseFixture = {
        blocked: true,
        slot: {
          leadMinutes: 120,
          practitionerId: "practitioner-id",
          scheduleStatus: "active",
          slotId: "slot-id",
          startAt: enMinutos(600),
        },
      };
      const { db, set } = createCancelDb();

      const result = await createAppointmentsClient(db).appointments.cancel({
        cancelledReason: "El paciente reprogramó",
        id: "appointment-id",
      });

      expect(slotStatusFrom(set)).toBe("closed");
      expect(
        (result as { slotRelease: { reason: string } }).slotRelease.reason
      ).toBe("practitioner_unavailable");
    });

    /** Un sobrecupo no ocupa cupo de parrilla: no hay nada que devolver. */
    test("una cita de sobrecupo se cancela sin cupo que liberar", async () => {
      slotReleaseFixture = { blocked: false, slot: null };
      const { db } = createCancelDb();

      const result = await createAppointmentsClient(db).appointments.cancel({
        cancelledReason: "Ya no requiere la consulta",
        id: "appointment-id",
      });

      expect(
        (result as { slotRelease: { message: string } }).slotRelease.message
      ).toContain("sobrecupo");
    });
  });
});
