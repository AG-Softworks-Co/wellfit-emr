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
    checkDuplicates(input: unknown): Promise<unknown>;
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
  primaryDocumentNumber: "123456789",
  primaryDocumentType: "CC",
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
    const db = {
      insert: createAuditAwareInsert(insert),
      select: createAuditAwareSelect(mock(() => ({ from: ripsFrom }))),
      update: mock(),
    };
    const client = createPatientsClient(db);

    const result = await client.patients.create({
      birthDate: "1990-01-01T00:00:00.000Z",
      firstName: "Ada",
      lastName1: "Lovelace",
      primaryDocumentNumber: "123456789",
      primaryDocumentType: "CC",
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
      primaryDocumentNumber: "123456789",
      primaryDocumentType: "CC",
      sexAtBirth: "F",
    });
    expect(typeof insertedValue?.id).toBe("string");
  });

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

  test("checkDuplicates clasifica exacta y posible; los comodines del nombre no rompen el prefiltro", async () => {
    mockPatientListScope();
    const contactWhere = mock(async () => [
      { patientId: "patient-id", phone: "+57 310 555 0198" },
    ]);
    const contactFrom = mock(() => ({ where: contactWhere }));

    const candidateLimit = mock(async () => [
      patientRecord,
      {
        ...patientRecord,
        id: "posible",
        primaryDocumentNumber: "999",
        primaryDocumentType: "TI",
      },
      {
        ...patientRecord,
        id: "otro",
        firstName: "Pedro",
        primaryDocumentNumber: "111",
        primaryDocumentType: "TI",
      },
    ]);
    const candidateWhere = mock(() => ({ limit: candidateLimit }));
    const candidateFrom = mock(() => ({ where: candidateWhere }));

    const select = createAuditAwareSelect(
      mock((projection?: unknown) => {
        if (
          projection &&
          typeof projection === "object" &&
          "phone" in projection
        ) {
          return { from: contactFrom };
        }
        return { from: candidateFrom };
      })
    );
    const db = {
      insert: createAuditAwareInsert(),
      select,
      update: mock(),
    };
    const client = createPatientsClient(db);

    const result = (await client.patients.checkDuplicates({
      birthDate: "1990-01-01T00:00:00.000Z",
      // Comodines de LIKE en el nombre: el prefiltro los sanea (SQLite LIKE no
      // tiene escape por defecto) y la clasificación pura decide con igualdad.
      firstName: "A_da%\\",
      lastName1: "Lovelace",
      primaryDocumentNumber: "123456789",
      primaryDocumentType: "CC",
    })) as {
      hasExactMatch: boolean;
      matches: { id: string; kind: string; maskedPhone: string | null }[];
    };

    expect(result.hasExactMatch).toBe(true);
    expect(result.matches).toHaveLength(2);
    expect(result.matches[0]).toMatchObject({
      id: "patient-id",
      kind: "exact_document",
      status: "Activo",
    });
    expect(result.matches[1]).toMatchObject({
      id: "posible",
      kind: "possible",
    });
    expect(result.matches[0]?.maskedPhone).toBe("••• ••• 0198");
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
