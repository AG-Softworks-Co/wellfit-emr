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

/** Campos que el listado añade con las uniones. */
const encounterRowExtras = {
  patientBirthDate: new Date("1990-01-01T00:00:00.000Z"),
  patientDocumentNumber: "70000001",
  patientDocumentType: "DNI",
  patientName: "Laura Herrera",
  patientSexAtBirth: "F",
  practitionerName: "Dra. Ana Fernández",
  serviceUnitName: "Consulta Externa",
  siteName: "Hospital Guillermo Kaelin de la Fuente",
};

const encounterRecord = {
  admissionSource: null,
  careModality: "presential",
  causeExternalCode: null,
  condicionDestinoCode: null,
  coverageId: null,
  createdAt: new Date("2026-04-23T00:00:00.000Z"),
  encounterClass: "AMB",
  encounterType: "clinical",
  endedAt: null,
  finalidadConsultaCode: null,
  id: "encounter-id",
  modalidadAtencionCode: null,
  patientId: "patient-id",
  reasonForVisit: "Consulta de control",
  serviceGroupCode: null,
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
      encounterClass: "AMB",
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
      encounterClass: "AMB",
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
    const listedRow = { ...encounterRecord, ...encounterRowExtras };

    // El listado une paciente, sede, unidad y profesional responsable, asi que
    // el doble tiene que soportar la cadena completa: subconsulta agrupada para
    // el responsable, uniones a la izquierda y el conteo aparte.
    const encounterOffset = mock(async () => [listedRow]);
    const encounterLimit = mock(() => ({ offset: encounterOffset }));
    const orderBy = mock(() => ({ limit: encounterLimit }));
    const encounterWhere = mock(() => ({ orderBy }));
    // `leftJoin` se encadena varias veces, asi que devuelve el mismo objeto.
    const encounterChain: {
      leftJoin: () => unknown;
      where: typeof encounterWhere;
    } = {
      leftJoin: () => encounterChain,
      where: encounterWhere,
    };
    const encounterFrom = mock(() => encounterChain);

    const totalWhere = mock(async () => [{ value: 1 }]);
    const totalChain: { leftJoin: () => unknown; where: typeof totalWhere } = {
      leftJoin: () => totalChain,
      where: totalWhere,
    };
    const totalFrom = mock(() => totalChain);

    const subqueryAs = mock(() => ({ encounterId: {}, practitionerId: {} }));
    const subqueryGroupBy = mock(() => ({ as: subqueryAs }));
    const subqueryFrom = mock(() => ({ groupBy: subqueryGroupBy }));

    const select = mock((projection?: Record<string, unknown>) => {
      if (projection && "value" in projection) {
        return { from: totalFrom };
      }
      if (projection && "practitionerId" in projection) {
        return { from: subqueryFrom };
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
      encounters: [listedRow],
      limit: 10,
      offset: 20,
      total: 1,
    });
    // El nombre viaja resuelto: la pantalla no debe volver a pedirlo por fila.
    const listed = result as {
      encounters: { patientName: string; siteName: string }[];
    };
    expect(listed.encounters[0]?.siteName).toBe(
      "Hospital Guillermo Kaelin de la Fuente"
    );
    expect(listed.encounters[0]?.patientName).toBe("Laura Herrera");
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

describe("clase de atención y grupo de servicio son campos distintos", () => {
  test("rechaza un código RIPS en la clase de atención", async () => {
    // «01» es el grupo de servicio de la exportación regulatoria. Cuando vivía
    // en `encounterClass`, el traslado y el censo leían un código de facturación
    // donde esperaban un nivel de atención.
    const client = createEncountersClient({
      insert: mock(),
      select: mock(() => ({
        from: mock(() => ({
          where: mock(() => ({ limit: mock(async () => []) })),
        })),
      })),
      update: mock(),
    });

    await expect(
      client.encounters.create({
        careModality: "intramural",
        encounterClass: "01",
        patientId: "patient-id",
        reasonForVisit: "Consulta",
        serviceUnitId: "service-unit-id",
        siteId: "site-id",
        startedAt: new Date(),
        status: "in-progress",
      })
    ).rejects.toThrow();
  });
});
