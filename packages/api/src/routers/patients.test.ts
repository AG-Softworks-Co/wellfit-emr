import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
import * as authorize from "../security/authorize";
import * as patientHorizontalScope from "../security/patient-horizontal-scope";
import {
  createAuditAwareInsert,
  createAuditAwareSelect,
  physicianActorForTests,
} from "../test-utils";
import { appRouter } from "./index";

interface PatientsClient {
  patients: {
    create(input: unknown): Promise<unknown>;
    get(input: unknown): Promise<unknown>;
    list(input: unknown): Promise<unknown>;
    update(input: unknown): Promise<unknown>;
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

const session = {
  user: {
    email: "clinician@example.com",
    id: "clinician-id",
    name: "Clinician",
  },
};

const patientRecord = {
  birthDate: new Date("1990-01-01T00:00:00.000Z"),
  countryCode: null,
  createdAt: new Date("2026-04-23T00:00:00.000Z"),
  deceasedAt: null,
  firstName: "Ada",
  genderIdentity: null,
  id: "patient-id",
  lastName1: "Lovelace",
  lastName2: null,
  middleName: null,
  municipalityCode: null,
  primaryDocumentNumber: "70123456",
  primaryDocumentType: "DNI",
  sexAtBirth: "F",
  updatedAt: new Date("2026-04-23T00:00:00.000Z"),
  zoneCode: null,
};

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

function createPatientsClient(db: MockDb): PatientsClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db),
  }) as unknown as PatientsClient;
}

const listScopeSpies: ReturnType<typeof spyOn>[] = [];

afterEach(() => {
  for (const restore of listScopeSpies.splice(0)) {
    restore.mockRestore();
  }
});

function mockPatientListScope() {
  listScopeSpies.push(
    spyOn(authorize, "requirePatientListScope").mockResolvedValue({
      siteIds: null,
      organizationId: "test-organization-id",
    }),
    spyOn(
      patientHorizontalScope,
      "patientInListScopeCondition"
    ).mockReturnValue(undefined),
    spyOn(patientHorizontalScope, "loadPatientCareSiteLinks").mockResolvedValue(
      []
    )
  );
}

const ALREADY_REGISTERED = /Ya existe un paciente/;

describe("patientsRouter", () => {
  test("creates a patient with a generated id", async () => {
    const returning = mock(async () => [patientRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const ripsLimit = mock(async () => [
      { code: "CC", name: "Cedula", enabled: true, extraData: null },
    ]);
    const ripsWhere = mock(() => ({ limit: ripsLimit }));
    const ripsFrom = mock(() => ({ where: ripsWhere }));

    /*
      La creacion consulta dos cosas distintas: el catalogo RIPS y si el
      documento ya existe. El doble las distingue por la proyeccion —la busqueda
      de duplicados solo pide `id`— porque devolver una fila a las dos haria que
      el alta se rechazara siempre por duplicado.
    */
    const emptyLimit = mock(async () => []);
    const emptyWhere = mock(() => ({ limit: emptyLimit }));
    const emptyFrom = mock(() => ({ where: emptyWhere }));
    const select = mock((projection?: unknown) => {
      const keys = Object.keys((projection ?? {}) as Record<string, unknown>);
      const isDuplicateLookup = keys.length === 1 && keys[0] === "id";
      return { from: isDuplicateLookup ? emptyFrom : ripsFrom };
    });

    const db = {
      insert: createAuditAwareInsert(insert),
      select: createAuditAwareSelect(select),
      update: mock(),
    };
    const client = createPatientsClient(db);

    const result = await client.patients.create({
      birthDate: "1990-01-01T00:00:00.000Z",
      firstName: "Ada",
      lastName1: "Lovelace",
      primaryDocumentNumber: "70123456",
      primaryDocumentType: "DNI",
      sexAtBirth: "F",
    });

    expect(result).toEqual(patientRecord);
    expect(insert).toHaveBeenCalled();
    const insertedValue = (values as MockWithCalls).mock.calls.at(0)?.at(0) as
      | { id?: unknown }
      | undefined;

    expect(insertedValue).toMatchObject({
      birthDate: new Date("1990-01-01T00:00:00.000Z"),
      firstName: "Ada",
      lastName1: "Lovelace",
      primaryDocumentNumber: "70123456",
      primaryDocumentType: "DNI",
      sexAtBirth: "F",
    });
    expect(typeof insertedValue?.id).toBe("string");
  });

  test("un documento ya registrado se rechaza con 409, no con un error interno", async () => {
    /*
      Antes esto salia como error interno: chocaba la restriccion unica de la
      base y quien lo leia entendia «algo se rompio» en vez de «esta persona ya
      esta registrada». La pantalla de alta hace su propia comprobacion, pero la
      pantalla no es la barrera: el mismo endpoint lo llaman la importacion, el
      asistente y cualquier integracion.
    */
    const ripsLimit = mock(async () => [
      { code: "CC", name: "Cedula", enabled: true, extraData: null },
    ]);
    const ripsFrom = mock(() => ({
      where: mock(() => ({ limit: ripsLimit })),
    }));
    const existingLimit = mock(async () => [{ id: "ya-existe" }]);
    const existingFrom = mock(() => ({
      where: mock(() => ({ limit: existingLimit })),
    }));
    const insert = mock();

    const db = {
      insert: createAuditAwareInsert(insert),
      select: createAuditAwareSelect(
        mock((projection?: unknown) => {
          const keys = Object.keys(
            (projection ?? {}) as Record<string, unknown>
          );
          return {
            from:
              keys.length === 1 && keys[0] === "id" ? existingFrom : ripsFrom,
          };
        })
      ),
      update: mock(),
    };
    const client = createPatientsClient(db);

    await expect(
      client.patients.create({
        birthDate: "1990-01-01T00:00:00.000Z",
        firstName: "Ada",
        lastName1: "Lovelace",
        primaryDocumentNumber: "70123456",
        primaryDocumentType: "DNI",
        sexAtBirth: "F",
      })
    ).rejects.toThrow(ALREADY_REGISTERED);

    // Y no se inserta nada: el rechazo es antes del INSERT, no un rollback.
    expect(insert).not.toHaveBeenCalled();
  });

  /*
    El borrado de un paciente con historia se comprueba en el recorrido E2E
    (`clinical-journey.e2e.ts`) y no aqui: la autorizacion por sede que envuelve
    a `patients/delete` usa `selectDistinct` sobre atenciones y sedes, y montar
    ese doble costaria mas codigo de andamio que de prueba, con mas sitios donde
    equivocarse que la propia regla. Contra la pila real se verifica de verdad.
  */

  test("returns NOT_FOUND when a patient does not exist", async () => {
    spyOn(patientHorizontalScope, "loadPatientCareSiteLinks").mockResolvedValue(
      []
    );
    const limit = mock(async () => []);
    const where = mock(() => ({ limit }));
    const from = mock(() => ({ where }));
    const select = createAuditAwareSelect(mock(() => ({ from })));
    const db = {
      insert: createAuditAwareInsert(),
      select,
      update: mock(),
    };
    const client = createPatientsClient(db);

    try {
      await client.patients.get({ id: "missing-patient-id" });
      throw new Error("Expected get to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe("NOT_FOUND");
    }
  });

  test("lists patients with pagination metadata", async () => {
    mockPatientListScope();
    const patientOffset = mock(async () => [patientRecord]);
    const patientLimit = mock(() => ({ offset: patientOffset }));
    const orderBy = mock(() => ({ limit: patientLimit }));
    const patientWhere = mock(() => ({ orderBy }));
    const patientFrom = mock(() => ({ where: patientWhere }));

    const totalWhere = mock(async () => [{ value: 1 }]);
    const totalFrom = mock(() => ({ where: totalWhere }));

    const select = createAuditAwareSelect(
      mock((projection?: unknown) => {
        if (projection) {
          return { from: totalFrom };
        }

        return { from: patientFrom };
      })
    );
    const db = {
      insert: createAuditAwareInsert(),
      select,
      update: mock(),
    };
    const client = createPatientsClient(db);

    const result = await client.patients.list({
      limit: 10,
      offset: 20,
      search: "Ada",
      sortBy: "firstName",
      sortDirection: "asc",
    });

    expect(result).toEqual({
      limit: 10,
      offset: 20,
      patients: [patientRecord],
      total: 1,
    });
    expect(patientLimit).toHaveBeenCalledWith(10);
    expect(patientOffset).toHaveBeenCalledWith(20);
    expect(totalWhere).toHaveBeenCalled();
  });

  test("rejects empty updates", async () => {
    mockPatientListScope();
    const patientLookupLimit = mock(async () => [{ id: "patient-id" }]);
    const patientLookupWhere = mock(() => ({ limit: patientLookupLimit }));
    const patientLookupFrom = mock(() => ({ where: patientLookupWhere }));
    const select = createAuditAwareSelect(
      mock(() => ({ from: patientLookupFrom }))
    );
    const db = {
      insert: createAuditAwareInsert(),
      select,
      update: mock(),
    };
    const client = createPatientsClient(db);

    try {
      await client.patients.update({ id: "patient-id" });
      throw new Error("Expected update to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
      expect(db.update).not.toHaveBeenCalled();
    }
  });
});
