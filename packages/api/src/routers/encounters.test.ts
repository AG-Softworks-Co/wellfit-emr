import { describe, expect, mock, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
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

  /**
   * `close` hace dos escrituras: cierra la atencion y, si la cita que la
   * origino sigue «en sala», la marca «atendida». Estos mocks devuelven la
   * cita enlazada y capturan el segundo `update`.
   */
  function createCloseDb(
    closedEncounter: unknown,
    linkedAppointment: { id: string; status: string } | null
  ) {
    const encounterReturning = mock(async () => [closedEncounter]);
    const encounterWhere = mock(() => ({ returning: encounterReturning }));
    const encounterSet = mock(() => ({ where: encounterWhere }));

    const appointmentWhere = mock(async () => undefined);
    const appointmentSet = mock(() => ({ where: appointmentWhere }));

    let call = 0;
    const update = mock(() => {
      call++;
      return call === 1 ? { set: encounterSet } : { set: appointmentSet };
    });

    const select = mock(() => ({
      from: mock(() => ({
        where: mock(() => ({
          limit: mock(async () =>
            linkedAppointment ? [linkedAppointment] : []
          ),
        })),
      })),
    }));

    return { appointmentSet, encounterSet, select, update };
  }

  test("closes an encounter", async () => {
    const closedEncounter = {
      ...encounterRecord,
      endedAt: new Date("2026-04-23T16:00:00.000Z"),
      status: "finished",
    };
    const { encounterSet, select, update } = createCloseDb(closedEncounter, {
      id: "appointment-id",
      status: "arrived",
    });
    const client = createEncountersClient({
      insert: mock(),
      select,
      update,
    });

    const result = await client.encounters.close({
      endedAt: "2026-04-23T16:00:00.000Z",
      id: "encounter-id",
    });

    expect(result).toEqual(closedEncounter);
    expect(encounterSet).toHaveBeenCalledWith({
      endedAt: new Date("2026-04-23T16:00:00.000Z"),
      status: "finished",
    });
  });

  test("cerrar la atencion marca la cita como atendida", async () => {
    const { appointmentSet, select, update } = createCloseDb(
      { ...encounterRecord, status: "finished" },
      { id: "appointment-id", status: "arrived" }
    );
    const client = createEncountersClient({ insert: mock(), select, update });

    await client.encounters.close({
      endedAt: "2026-04-23T16:00:00.000Z",
      id: "encounter-id",
    });

    expect(appointmentSet).toHaveBeenCalledWith({ status: "completed" });
  });

  test("no pisa una cita cancelada al cerrar la atencion", async () => {
    // `cancelled` es estado final: la maquina de estados no deja salir de ahi.
    const { appointmentSet, select, update } = createCloseDb(
      { ...encounterRecord, status: "finished" },
      { id: "appointment-id", status: "cancelled" }
    );
    const client = createEncountersClient({ insert: mock(), select, update });

    await client.encounters.close({
      endedAt: "2026-04-23T16:00:00.000Z",
      id: "encounter-id",
    });

    expect(appointmentSet).not.toHaveBeenCalled();
  });

  test("una atencion sin cita se cierra igual", async () => {
    const { appointmentSet, select, update } = createCloseDb(
      { ...encounterRecord, status: "finished" },
      null
    );
    const client = createEncountersClient({ insert: mock(), select, update });

    await expect(
      client.encounters.close({
        endedAt: "2026-04-23T16:00:00.000Z",
        id: "encounter-id",
      })
    ).resolves.toBeDefined();
    expect(appointmentSet).not.toHaveBeenCalled();
  });
});
