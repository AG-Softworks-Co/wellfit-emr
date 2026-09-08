import { describe, expect, mock, test } from "bun:test";
import {
  appointment,
  encounter,
  encounterParticipant,
} from "@ibt-his-platform/db/schema/clinical";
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
  causeExternalCode: null,
  condicionDestinoCode: null,
  coverageId: null,
  createdAt: new Date("2026-04-23T00:00:00.000Z"),
  encounterClass: "AMB",
  encounterType: "clinical",
  endedAt: null,
  finalidadConsultaCode: null,
  id: "encounter-id",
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
  /**
   * La base falsa del cierre.
   *
   * Reparte por **tabla** y no por orden de llamada. Repartir por orden es
   * frágil de una forma engañosa: al pasar el cierre por el punto único
   * aparecieron dos escrituras más —las participaciones y la relectura— y el
   * stub siguió respondiendo, pero a la pregunta equivocada.
   *
   * Por defecto el episodio tiene financiador y diagnóstico principal, porque
   * ese es el caso que estas pruebas quieren ejercitar. Que se pueda cerrar sin
   * ellos lo comprueban las pruebas de la regla, no estas.
   */
  function createCloseDb(
    closedEncounter: Record<string, unknown>,
    linkedAppointment: { id: string; status: string } | null,
    options: { principalDiagnoses?: number } = {}
  ) {
    const encounterSet = mock(() => ({ where: mock(async () => undefined) }));
    const appointmentSet = mock(() => ({ where: mock(async () => undefined) }));
    const participantSet = mock(() => ({ where: mock(async () => undefined) }));

    /*
      Se comparan las tablas por identidad y no por nombre: leer el nombre
      depende de como Drizzle guarde sus metadatos, que es detalle interno, y
      una comparacion que falla en silencio devuelve el stub equivocado sin
      decirlo.
    */
    const update = mock((table: unknown) => {
      if (table === encounter) {
        return { set: encounterSet };
      }
      if (table === encounterParticipant) {
        return { set: participantSet };
      }
      return { set: appointmentSet };
    });

    const select = mock((projection?: unknown) => {
      // El recuento de diagnosticos principales: `count()` sin `limit`.
      if (
        projection &&
        typeof projection === "object" &&
        "total" in projection
      ) {
        return {
          from: mock(() => ({
            where: mock(async () => [
              { total: options.principalDiagnoses ?? 1 },
            ]),
          })),
        };
      }
      return {
        from: mock((table: unknown) => ({
          where: mock(() => ({
            limit: mock(() => {
              if (table === encounter) {
                return Promise.resolve([closedEncounter]);
              }
              if (table === appointment) {
                return Promise.resolve(
                  linkedAppointment ? [linkedAppointment] : []
                );
              }
              return Promise.resolve([]);
            }),
          })),
        })),
      };
    });

    return { appointmentSet, encounterSet, participantSet, select, update };
  }

  test("closes an encounter", async () => {
    const closedEncounter = {
      ...encounterRecord,
      coverageId: "coverage-id",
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
      { ...encounterRecord, coverageId: "coverage-id", status: "finished" },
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
      { ...encounterRecord, coverageId: "coverage-id", status: "finished" },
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
      { ...encounterRecord, coverageId: "coverage-id", status: "finished" },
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
