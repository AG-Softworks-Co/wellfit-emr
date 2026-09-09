import { describe, expect, mock, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
import {
  createAuthorizationAwareDb,
  physicianActorForTests,
} from "../test-utils";
import { appRouter } from "./index";

interface ClinicalDocumentsClient {
  clinicalDocuments: {
    create(input: unknown): Promise<unknown>;
    delete(input: unknown): Promise<unknown>;
    get(input: unknown): Promise<unknown>;
    list(input: unknown): Promise<unknown>;
    listVersions(input: unknown): Promise<unknown>;
    sign(input: unknown): Promise<unknown>;
    correct(input: unknown): Promise<unknown>;
    void(input: unknown): Promise<unknown>;
  };
}

interface MockDb {
  insert: ReturnType<typeof mock>;
  select: ReturnType<typeof mock>;
  transaction: ReturnType<typeof mock>;
  update: ReturnType<typeof mock>;
}

const session = {
  user: {
    email: "clinician@example.com",
    id: "clinician-id",
    name: "Clinician",
  },
};

const documentRecord = {
  createdAt: new Date("2026-04-23T00:00:00.000Z"),
  createdBy: "clinician-id",
  currentVersionId: "version-id",
  documentType: "evolucion_medica",
  encounterId: "encounter-id",
  id: "document-id",
  patientId: "patient-id",
  status: "draft",
  voidedAt: null,
  voidedByUserId: null,
  voidReason: null,
};

async function computeSha256(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

const versionPayload = { note: "content" };
const versionHash = await computeSha256(JSON.stringify(versionPayload));

const versionRecord = {
  authorPractitionerId: "practitioner-id",
  authorUserId: "clinician-id",
  correctionReason: null,
  createdAt: new Date("2026-04-23T00:00:00.000Z"),
  documentId: "document-id",
  hashSha256: versionHash,
  id: "version-id",
  isCurrent: true,
  payloadJson: versionPayload,
  signatureHashSha256: null,
  signatureMetadataJson: null,
  signedAt: null,
  signedByUserId: null,
  signedIpHash: null,
  signedUserAgent: null,
  supersedesVersionId: null,
  textRendered: null,
  versionNo: 1,
};

function createMockContext(db: MockDb): Context {
  const authDb = createAuthorizationAwareDb(db);
  return {
    auth: { api: {} },
    db: authDb,
    headers: new Headers(),
    session,
    actor: physicianActorForTests(session.user.id),
  } as unknown as Context;
}

function createClinicalDocumentsClient(db: MockDb): ClinicalDocumentsClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db),
  }) as unknown as ClinicalDocumentsClient;
}

describe("clinicalDocumentsRouter", () => {
  test("creates a document with a generated id", async () => {
    let returningCallCount = 0;
    const txReturning = mock(() => {
      returningCallCount++;
      if (returningCallCount === 1) {
        return Promise.resolve([documentRecord]);
      }
      if (returningCallCount === 2) {
        return Promise.resolve([versionRecord]);
      }
      if (returningCallCount === 3) {
        return Promise.resolve([documentRecord]);
      }
      return Promise.resolve([]);
    });
    const txValues = mock(() => ({ returning: txReturning }));
    const txInsert = mock(() => ({ values: txValues }));

    const txUpdateReturning = mock(async () => [documentRecord]);
    const txUpdateWhere = mock(() => ({ returning: txUpdateReturning }));
    const txUpdateSet = mock(() => ({ where: txUpdateWhere }));
    const txUpdate = mock(() => ({ set: txUpdateSet }));

    const tx = {
      insert: txInsert,
      select: mock(),
      update: txUpdate,
    };

    const transaction = mock(
      async (callback: (tx: unknown) => Promise<unknown>) => callback(tx)
    );

    const db = {
      insert: mock(),
      select: mock(),
      transaction,
      update: mock(),
    };

    const client = createClinicalDocumentsClient(db);

    const result = await client.clinicalDocuments.create({
      authorPractitionerId: "practitioner-id",
      documentType: "evolucion_medica",
      encounterId: "encounter-id",
      patientId: "patient-id",
      payloadJson: { note: "content" },
      sections: [
        {
          sectionCode: "subjective",
          sectionOrder: 1,
          sectionPayloadJson: { text: "Patient feels better" },
        },
      ],
    });

    expect(result).toEqual(documentRecord);
    expect(transaction).toHaveBeenCalled();
  });

  test("returns NOT_FOUND when document does not exist", async () => {
    const limit = mock(async () => []);
    const where = mock(() => ({ limit }));
    const from = mock(() => ({ where }));
    const select = mock(() => ({ from }));
    const db = {
      insert: mock(),
      select,
      transaction: mock(),
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    try {
      await client.clinicalDocuments.get({ id: "missing-doc-id" });
      throw new Error("Expected get to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe("NOT_FOUND");
    }
  });

      /*
      La consulta une con `patient` para que la fila diga de quien es. El
      simulacro distingue las dos consultas por su proyeccion: la del conteo
      pide `{ value }` y no une nada.
    */
test("lists documents with pagination metadata", async () => {
    const docOffset = mock(async () => [
      {
        firstName: "Rosa",
        lastName1: "Quispe",
        lastName2: null,
        middleName: null,
        row: documentRecord,
      },
    ]);
    const docLimit = mock(() => ({ offset: docOffset }));
    const orderBy = mock(() => ({ limit: docLimit }));
    const docWhere = mock(() => ({ orderBy }));
    const docLeftJoin = mock(() => ({ where: docWhere }));
    const docFrom = mock(() => ({ leftJoin: docLeftJoin }));

    const totalWhere = mock(async () => [{ value: 1 }]);
    const totalFrom = mock(() => ({ where: totalWhere }));

    const select = mock((projection?: Record<string, unknown>) => {
      if (projection && "value" in projection) {
        return { from: totalFrom };
      }
      return { from: docFrom };
    });

    const db = {
      insert: mock(),
      select,
      transaction: mock(),
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    const result = await client.clinicalDocuments.list({
      limit: 10,
      offset: 20,
      patientId: "patient-id",
      sortDirection: "desc",
    });

    expect(result).toEqual({
      documents: [{ ...documentRecord, patientName: "Rosa Quispe" }],
      limit: 10,
      offset: 20,
      total: 1,
    });
  });

      /*
      La consulta une con `patient` para que la fila diga de quien es. El
      simulacro distingue las dos consultas por su proyeccion: la del conteo
      pide `{ value }` y no une nada.
    */
test("lists documents filtered by status", async () => {
    const docOffset = mock(async () => [
      {
        firstName: "Rosa",
        lastName1: "Quispe",
        lastName2: null,
        middleName: null,
        row: documentRecord,
      },
    ]);
    const docLimit = mock(() => ({ offset: docOffset }));
    const orderBy = mock(() => ({ limit: docLimit }));
    const docWhere = mock(() => ({ orderBy }));
    const docLeftJoin = mock(() => ({ where: docWhere }));
    const docFrom = mock(() => ({ leftJoin: docLeftJoin }));

    const totalWhere = mock(async () => [{ value: 1 }]);
    const totalFrom = mock(() => ({ where: totalWhere }));

    const select = mock((projection?: Record<string, unknown>) => {
      if (projection && "value" in projection) {
        return { from: totalFrom };
      }
      return { from: docFrom };
    });

    const db = {
      insert: mock(),
      select,
      transaction: mock(),
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    const result = await client.clinicalDocuments.list({
      limit: 10,
      offset: 0,
      patientId: "patient-id",
      status: "draft",
      sortDirection: "desc",
    });

    expect(result).toEqual({
      documents: [{ ...documentRecord, patientName: "Rosa Quispe" }],
      limit: 10,
      offset: 0,
      total: 1,
    });
  });

  test("signs a document version and updates parent status to signed", async () => {
    const docLimit = mock(async () => [documentRecord]);
    const docWhere = mock(() => ({ limit: docLimit }));
    const docFrom = mock(() => ({ where: docWhere }));

    const versionLimit = mock(async () => [versionRecord]);
    const versionWhere = mock(() => ({ limit: versionLimit }));
    const versionFrom = mock(() => ({ where: versionWhere }));

    const signedVersion = { ...versionRecord, signedAt: new Date() };
    const versionReturning = mock(async () => [signedVersion]);
    const versionUpdateWhere = mock(() => ({ returning: versionReturning }));
    const versionUpdateSet = mock(() => ({ where: versionUpdateWhere }));
    const txUpdate = mock(() => ({ set: versionUpdateSet }));

    const tx = {
      update: txUpdate,
    };
    const transaction = mock(
      async (callback: (tx: unknown) => Promise<unknown>) => callback(tx)
    );

    let selectCallCount = 0;
    const select = mock((_projection?: unknown) => {
      selectCallCount++;
      if (selectCallCount === 1) {
        return { from: docFrom };
      }
      return { from: versionFrom };
    });

    const db = {
      insert: mock(),
      select,
      transaction,
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    const result = await client.clinicalDocuments.sign({
      id: "document-id",
    });

    expect(result).toEqual(signedVersion);
    expect(transaction).toHaveBeenCalled();
    expect(txUpdate).toHaveBeenCalledTimes(2);
  });

  test("rejects sign when transaction update returns empty", async () => {
    const docLimit = mock(async () => [documentRecord]);
    const docWhere = mock(() => ({ limit: docLimit }));
    const docFrom = mock(() => ({ where: docWhere }));

    const versionLimit = mock(async () => [versionRecord]);
    const versionWhere = mock(() => ({ limit: versionLimit }));
    const versionFrom = mock(() => ({ where: versionWhere }));

    const versionReturning = mock(async () => []);
    const versionUpdateWhere = mock(() => ({ returning: versionReturning }));
    const versionUpdateSet = mock(() => ({ where: versionUpdateWhere }));
    const txUpdate = mock(() => ({ set: versionUpdateSet }));

    const tx = {
      update: txUpdate,
    };
    const transaction = mock(
      async (callback: (tx: unknown) => Promise<unknown>) => callback(tx)
    );

    let selectCallCount = 0;
    const select = mock((_projection?: unknown) => {
      selectCallCount++;
      if (selectCallCount === 1) {
        return { from: docFrom };
      }
      return { from: versionFrom };
    });

    const db = {
      insert: mock(),
      select,
      transaction,
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    try {
      await client.clinicalDocuments.sign({
        id: "document-id",
      });
      throw new Error("Expected sign to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"INTERNAL_SERVER_ERROR", unknown>).code).toBe(
        "INTERNAL_SERVER_ERROR"
      );
    }
  });

  test("rejects sign when document has no current version", async () => {
    const noVersionDoc = { ...documentRecord, currentVersionId: null };
    const docLimit = mock(async () => [noVersionDoc]);
    const docWhere = mock(() => ({ limit: docLimit }));
    const docFrom = mock(() => ({ where: docWhere }));
    const select = mock(() => ({ from: docFrom }));

    const db = {
      insert: mock(),
      select,
      transaction: mock(),
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    try {
      await client.clinicalDocuments.sign({ id: "document-id" });
      throw new Error("Expected sign to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("rejects sign when document is already signed", async () => {
    const signedDoc = { ...documentRecord, status: "signed" };
    const docLimit = mock(async () => [signedDoc]);
    const docWhere = mock(() => ({ limit: docLimit }));
    const docFrom = mock(() => ({ where: docWhere }));
    const select = mock(() => ({ from: docFrom }));

    const db = {
      insert: mock(),
      select,
      transaction: mock(),
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    try {
      await client.clinicalDocuments.sign({ id: "document-id" });
      throw new Error("Expected sign to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("rejects sign when hash mismatch", async () => {
    const docLimit = mock(async () => [documentRecord]);
    const docWhere = mock(() => ({ limit: docLimit }));
    const docFrom = mock(() => ({ where: docWhere }));

    const badVersion = {
      ...versionRecord,
      hashSha256: "tampered-hash",
      payloadJson: { note: "different content" },
    };
    const versionLimit = mock(async () => [badVersion]);
    const versionWhere = mock(() => ({ limit: versionLimit }));
    const versionAnd = mock(() => ({ where: versionWhere }));
    const versionFrom = mock(() => ({ where: versionAnd }));

    const select = mock((projection?: unknown) => {
      if (projection) {
        return { from: versionFrom };
      }
      return { from: docFrom };
    });

    const db = {
      insert: mock(),
      select,
      transaction: mock(),
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    try {
      await client.clinicalDocuments.sign({ id: "document-id" });
      throw new Error("Expected sign to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("rejects correction when document is draft", async () => {
    const docLimit = mock(async () => [documentRecord]);
    const docWhere = mock(() => ({ limit: docLimit }));
    const docFrom = mock(() => ({ where: docWhere }));
    const select = mock(() => ({ from: docFrom }));

    const db = {
      insert: mock(),
      select,
      transaction: mock(),
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    try {
      await client.clinicalDocuments.correct({
        id: "document-id",
        authorPractitionerId: "practitioner-id",
        correctionReason: "Fix typo",
        payloadJson: { note: "updated" },
        sections: [],
      });
      throw new Error("Expected correct to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("rejects physical delete when document is signed", async () => {
    const signedDoc = { ...documentRecord, status: "signed" };
    const docLimit = mock(async () => [signedDoc]);
    const docWhere = mock(() => ({ limit: docLimit }));
    const docFrom = mock(() => ({ where: docWhere }));
    const select = mock(() => ({ from: docFrom }));

    const db = {
      insert: mock(),
      select,
      transaction: mock(),
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    try {
      await client.clinicalDocuments.delete({ id: "document-id" });
      throw new Error("Expected delete to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("allows void when document is signed", async () => {
    const signedDoc = { ...documentRecord, status: "signed" };
    const docLimit = mock(async () => [signedDoc]);
    const docWhere = mock(() => ({ limit: docLimit }));
    const docFrom = mock(() => ({ where: docWhere }));

    const voidedDoc = { ...signedDoc, status: "voided" };
    const updateReturning = mock(async () => [voidedDoc]);
    const updateWhere = mock(() => ({ returning: updateReturning }));
    const updateSet = mock(() => ({ where: updateWhere }));
    const update = mock(() => ({ set: updateSet }));

    const select = mock(() => ({ from: docFrom }));
    const db = {
      insert: mock(),
      select,
      transaction: mock(),
      update,
    };
    const client = createClinicalDocumentsClient(db);

    const result = await client.clinicalDocuments.void({
      id: "document-id",
      voidReason: "Patient request",
    });

    expect(result).toEqual(voidedDoc);
  });

  test("lists versions for a document", async () => {
    const docLimit = mock(async () => [documentRecord]);
    const docWhere = mock(() => ({ limit: docLimit }));
    const docFrom = mock(() => ({ where: docWhere }));

    const versions = [versionRecord];
    const versionFrom = mock(() => ({
      where: (_condition: unknown) => ({
        orderBy: (_order: unknown) => Promise.resolve(versions),
      }),
    }));

    let selectCallCount = 0;
    const select = mock((_projection?: unknown) => {
      selectCallCount++;
      if (selectCallCount === 1) {
        return { from: docFrom };
      }
      return { from: versionFrom };
    });

    const db = {
      insert: mock(),
      select,
      transaction: mock(),
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    const result = await client.clinicalDocuments.listVersions({
      id: "document-id",
    });

    expect(result).toEqual(versions);
  });
});
