import { describe, expect, mock, spyOn, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
import * as notificationsEnqueue from "../notifications/enqueue";
import * as auditModule from "../security/audit";
import {
  createAuthorizationAwareDb,
  physicianActorForTests,
} from "../test-utils";
import { appRouter } from "./index";

interface EncountersClient {
  encounters: {
    close(input: unknown): Promise<unknown>;
    create(input: unknown): Promise<unknown>;
    get(input: unknown): Promise<unknown>;
    list(input: unknown): Promise<unknown>;
  };
}

interface MockDb {
  insert: ReturnType<typeof mock>;
  select: ReturnType<typeof mock>;
  update: ReturnType<typeof mock>;
}

interface MockWithCalls {
  mock: {
    calls: unknown[][];
  };
}

const encounterRecord = {
  admissionSource: null,
  careModality: "presential",
  causeExternalCode: null,
  condicionDestinoCode: null,
  createdAt: new Date("2026-04-23T00:00:00.000Z"),
  encounterClass: "ambulatory",
  encounterType: "clinical",
  endedAt: null,
  finalidadConsultaCode: null,
  id: "encounter-id",
  modalidadAtencionCode: null,
  patientId: "patient-id",
  reasonForVisit: "Consulta de control",
  serviceUnitId: "service-unit-id",
  siteId: "site-id",
  startedAt: new Date("2026-04-23T15:00:00.000Z"),
  status: "in-progress",
  updatedAt: new Date("2026-04-23T00:00:00.000Z"),
  vidaCode: null,
};

function createMockContext(db: MockDb): Context {
  const authDb = createAuthorizationAwareDb(db);
  return {
    auth: {
      api: {},
    },
    db: authDb,
    headers: new Headers(),
    session: {
      user: {
        id: "clinician-id",
      },
    },
    actor: physicianActorForTests("clinician-id"),
  } as unknown as Context;
}

function createEncountersClient(db: MockDb): EncountersClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db),
  }) as unknown as EncountersClient;
}

describe("encountersRouter", () => {
  test("creates an encounter with a generated id", async () => {
    const returning = mock(async () => [encounterRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const ripsLimit = mock(async () => [
      { code: "01", name: "Valid", enabled: true, extraData: null },
    ]);
    const ripsWhere = mock(() => ({ limit: ripsLimit }));
    const ripsFrom = mock(() => ({ where: ripsWhere }));
    const client = createEncountersClient({
      insert,
      select: mock(() => ({ from: ripsFrom })),
      update: mock(),
    });

    const result = await client.encounters.create({
      careModality: "presential",
      encounterClass: "ambulatory",
      patientId: "patient-id",
      reasonForVisit: "Consulta de control",
      serviceUnitId: "service-unit-id",
      siteId: "site-id",
      startedAt: "2026-04-23T15:00:00.000Z",
    });
    const insertedValue = (values as MockWithCalls).mock.calls.at(0)?.at(0) as
      | { id?: unknown }
      | undefined;

    expect(result).toEqual(encounterRecord);
    expect(insertedValue).toMatchObject({
      careModality: "presential",
      encounterClass: "ambulatory",
      encounterType: "clinical",
      patientId: "patient-id",
      reasonForVisit: "Consulta de control",
      serviceUnitId: "service-unit-id",
      siteId: "site-id",
      startedAt: new Date("2026-04-23T15:00:00.000Z"),
      status: "in-progress",
    });
    expect(typeof insertedValue?.id).toBe("string");
  });

  test("creates a documentary encounter without RIPS catalog validation", async () => {
    const documentaryEncounter = {
      ...encounterRecord,
      careModality: "documentary",
      encounterClass: "documentary",
      encounterType: "documentary",
      reasonForVisit: "Actualización de datos del paciente",
    };
    const returning = mock(async () => [documentaryEncounter]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const select = mock();
    const client = createEncountersClient({
      insert,
      select,
      update: mock(),
    });

    const result = await client.encounters.create({
      careModality: "documentary",
      encounterClass: "documentary",
      encounterType: "documentary",
      patientId: "patient-id",
      reasonForVisit: "Actualización de datos del paciente",
      serviceUnitId: "service-unit-id",
      siteId: "site-id",
      startedAt: "2026-04-23T15:00:00.000Z",
    });

    expect(result).toEqual(documentaryEncounter);
    expect(select).not.toHaveBeenCalled();
  });

  test("returns NOT_FOUND when an encounter does not exist", async () => {
    const limit = mock(async () => []);
    const where = mock(() => ({ limit }));
    const from = mock(() => ({ where }));
    const select = mock(() => ({ from }));
    const client = createEncountersClient({
      insert: mock(),
      select,
      update: mock(),
    });

    try {
      await client.encounters.get({ id: "missing-encounter-id" });
      throw new Error("Expected get to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe("NOT_FOUND");
    }
  });

  test("lists encounters with filters and pagination metadata", async () => {
    const encounterOffset = mock(async () => [encounterRecord]);
    const encounterLimit = mock(() => ({ offset: encounterOffset }));
    const orderBy = mock(() => ({ limit: encounterLimit }));
    const encounterWhere = mock(() => ({ orderBy }));
    const encounterFrom = mock(() => ({ where: encounterWhere }));
    const totalWhere = mock(async () => [{ value: 1 }]);
    const totalFrom = mock(() => ({ where: totalWhere }));
    const select = mock((projection?: unknown) => {
      if (projection) {
        return { from: totalFrom };
      }

      return { from: encounterFrom };
    });
    const client = createEncountersClient({
      insert: mock(),
      select,
      update: mock(),
    });

    const result = await client.encounters.list({
      limit: 10,
      offset: 20,
      patientId: "patient-id",
      search: "control",
      status: "in-progress",
    });

    expect(result).toEqual({
      encounters: [encounterRecord],
      limit: 10,
      offset: 20,
      total: 1,
    });
    expect(encounterWhere).toHaveBeenCalled();
    expect(encounterLimit).toHaveBeenCalledWith(10);
    expect(encounterOffset).toHaveBeenCalledWith(20);
    expect(totalWhere).toHaveBeenCalled();
  });

  test("closes an encounter", async () => {
    const closedEncounter = {
      ...encounterRecord,
      endedAt: new Date("2026-04-23T16:00:00.000Z"),
      status: "finished",
    };
    let updateCalls = 0;
    const update = mock(() => {
      updateCalls += 1;
      // Sin cita vinculada: el segundo UPDATE (cita) devuelve 0 filas.
      const rows = updateCalls === 1 ? [closedEncounter] : [];
      const returning = mock(async () => rows);
      const where = mock(() => ({ returning }));
      const set = mock(() => ({ where }));
      return { set };
    });
    const client = createEncountersClient({
      insert: mock(),
      select: mock(),
      update,
    });

    const result = await client.encounters.close({
      endedAt: "2026-04-23T16:00:00.000Z",
      id: "encounter-id",
    });

    expect(result).toEqual({ ...closedEncounter, appointmentAdvanced: false });
    expect(updateCalls).toBe(2);
  });

  test("completes the linked appointment when closing an encounter (lote 5.3)", async () => {
    const closedEncounter = {
      ...encounterRecord,
      endedAt: new Date("2026-04-23T16:00:00.000Z"),
      status: "finished",
    };
    const advancedAppointment = {
      id: "appointment-1",
      patientId: "patient-id",
      status: "completed",
    };
    const setArgs: unknown[] = [];
    let updateCalls = 0;
    const update = mock(() => {
      updateCalls += 1;
      const rows =
        updateCalls === 1 ? [closedEncounter] : [advancedAppointment];
      const returning = mock(async () => rows);
      const where = mock(() => ({ returning }));
      const set = mock((values: unknown) => {
        setArgs.push(values);
        return { where };
      });
      return { set };
    });
    const client = createEncountersClient({
      insert: mock(),
      select: mock(),
      update,
    });
    const cancelSpy = spyOn(
      notificationsEnqueue,
      "cancelPendingNotificationsSafe"
    ).mockResolvedValue(undefined);

    try {
      const result = await client.encounters.close({
        endedAt: "2026-04-23T16:00:00.000Z",
        id: "encounter-id",
      });

      expect(result).toEqual({
        ...closedEncounter,
        appointmentAdvanced: true,
      });
      // Segunda escritura: solo la cita, a `completed`, sin tocar terminales
      // (el WHERE condicional lo garantiza; aquí el mock devuelve la fila).
      expect(setArgs.at(1)).toEqual({ status: "completed" });
      // Hook existente reutilizado: se anulan los avisos pendientes.
      expect(cancelSpy).toHaveBeenCalledWith(
        expect.anything(),
        "appointment-1"
      );
    } finally {
      cancelSpy.mockRestore();
    }
  });

  test("reports appointmentAdvanced:false and audits when advancing the appointment fails", async () => {
    const closedEncounter = {
      ...encounterRecord,
      endedAt: new Date("2026-04-23T16:00:00.000Z"),
      status: "finished",
    };
    let updateCalls = 0;
    const update = mock(() => {
      updateCalls += 1;
      if (updateCalls === 1) {
        const returning = mock(async () => [closedEncounter]);
        const where = mock(() => ({ returning }));
        const set = mock(() => ({ where }));
        return { set };
      }
      // El UPDATE de la cita falla: el cierre clínico ya quedó guardado.
      throw new Error("appointment update boom");
    });
    const client = createEncountersClient({
      insert: mock(),
      select: mock(),
      update,
    });
    const auditSpy = spyOn(auditModule, "recordAuditEventSafe");
    const cancelSpy = spyOn(
      notificationsEnqueue,
      "cancelPendingNotificationsSafe"
    ).mockResolvedValue(undefined);

    try {
      const result = await client.encounters.close({
        endedAt: "2026-04-23T16:00:00.000Z",
        id: "encounter-id",
      });

      // El encuentro queda cerrado y el cliente ve que la cita no avanzó.
      expect(result).toEqual({
        ...closedEncounter,
        appointmentAdvanced: false,
      });
      expect(updateCalls).toBe(2);
      expect(cancelSpy).not.toHaveBeenCalled();
      // El fallo del UPDATE deja rastro de auditoría (no silencioso).
      const failureCall = auditSpy.mock.calls
        .map((call) => call[1])
        .find(
          (input) =>
            typeof input === "object" &&
            input !== null &&
            (input as { actionCode?: string }).actionCode ===
              "appointment.complete"
        ) as { resultCode?: string } | undefined;
      expect(failureCall?.resultCode).toBe("failed");
    } finally {
      auditSpy.mockRestore();
      cancelSpy.mockRestore();
    }
  });

  test("leaves terminal appointments untouched when closing an encounter", async () => {
    const closedEncounter = {
      ...encounterRecord,
      endedAt: new Date("2026-04-23T16:00:00.000Z"),
      status: "finished",
    };
    let updateCalls = 0;
    const update = mock(() => {
      updateCalls += 1;
      // La cita vinculada ya está en estado terminal: 0 filas.
      const rows = updateCalls === 1 ? [closedEncounter] : [];
      const returning = mock(async () => rows);
      const where = mock(() => ({ returning }));
      const set = mock(() => ({ where }));
      return { set };
    });
    const client = createEncountersClient({
      insert: mock(),
      select: mock(),
      update,
    });
    const cancelSpy = spyOn(
      notificationsEnqueue,
      "cancelPendingNotificationsSafe"
    ).mockResolvedValue(undefined);

    try {
      const result = await client.encounters.close({
        endedAt: "2026-04-23T16:00:00.000Z",
        id: "encounter-id",
      });

      expect(result).toEqual({
        ...closedEncounter,
        appointmentAdvanced: false,
      });
      expect(updateCalls).toBe(2);
      // Sin avance no hay efectos: idempotente, sin notificaciones.
      expect(cancelSpy).not.toHaveBeenCalled();
    } finally {
      cancelSpy.mockRestore();
    }
  });
});
