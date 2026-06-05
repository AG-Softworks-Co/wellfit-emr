import { describe, expect, mock, test } from "bun:test";
import { createRouterClient } from "@orpc/server";

import type { Context } from "../context";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES, PERMISSIONS } from "../security/permissions";
import {
  createAuthorizationAwareDb,
  physicianActorForTests,
} from "../test-utils";
import { appRouter } from "./index";

interface HandlerAuditClient {
  clinicalDocuments: {
    sign(input: { id: string }): Promise<unknown>;
  };
  ihceBundles: {
    get(input: { id: string }): Promise<unknown>;
  };
  medicationOrders: {
    get(input: { id: string }): Promise<unknown>;
    listAdministrations(input: {
      limit: number;
      medicationOrderId: string;
      offset: number;
    }): Promise<unknown>;
  };
  ripsExports: {
    get(input: { id: string }): Promise<unknown>;
  };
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
};

const versionRecord = {
  authorPractitionerId: "practitioner-id",
  authorUserId: "clinician-id",
  correctionReason: null,
  createdAt: new Date("2026-04-23T00:00:00.000Z"),
  documentId: "document-id",
  hashSha256: "abc123",
  id: "version-id",
  isCurrent: true,
  payloadJson: { note: "content" },
  signedAt: null,
  signedByUserId: null,
  supersedesVersionId: null,
  textRendered: null,
  versionNo: 1,
};

const ihceBundleRecord = {
  bundleJson: {},
  bundleType: "composition",
  encounterId: "encounter-id",
  generatedAt: new Date("2026-04-23T00:00:00.000Z"),
  id: "bundle-id",
  responseCode: null,
  sentAt: null,
  status: "generated",
  vidaCode: null,
};

const ripsExportRecord = {
  cuv: null,
  generatedAt: new Date("2026-04-23T00:00:00.000Z"),
  id: "export-id",
  invoiceNumber: null,
  muvResponseJson: null,
  noteNumber: null,
  noteType: null,
  numUsers: null,
  operationType: "FEV_RIPS",
  organizationTaxId: null,
  payloadJson: null,
  payerId: "payer-id",
  periodFrom: new Date("2026-04-01T00:00:00.000Z"),
  periodTo: new Date("2026-04-30T00:00:00.000Z"),
  sentAt: null,
  status: "draft",
  totalValue: null,
  validationResultJson: null,
};

const medicationOrderRecord = {
  atcCode: null,
  concentration: "500mg",
  diagnosisId: null,
  dosageForm: "tablet",
  dose: "1",
  doseUnit: null,
  durationText: "7 days",
  encounterId: "encounter-id",
  frequencyText: "daily",
  genericName: "acetaminophen",
  id: "order-id",
  indications: null,
  patientId: "patient-id",
  prescriberId: "practitioner-id",
  quantityTotal: "7",
  routeCode: "oral",
  signedAt: new Date("2026-04-23T00:00:00.000Z"),
  status: "active",
  validUntil: null,
};

function createEncounterLookupSelect(patientId = "patient-id") {
  const limit = mock(async () => [{ patientId }]);
  const where = mock(() => ({ limit }));
  const from = mock(() => ({ where }));
  return mock(() => ({ from }));
}

function createAuditCapture() {
  const auditReturning = mock(async () => [
    {
      actionCode: "success",
      channel: "orpc",
      encounterId: null,
      entityId: null,
      entityType: "unknown",
      id: 1,
      ipHash: null,
      occurredAt: new Date(),
      patientId: null,
      reasonCode: null,
      resultCode: "success",
      userId: session.user.id,
    },
  ]);
  const auditValues = mock((payload: unknown) => {
    captured.push(payload);
    return { returning: auditReturning };
  });
  const insert = mock(() => ({ values: auditValues }));
  const captured: unknown[] = [];
  return { insert, auditValues, captured };
}

function createMockContext(db: {
  insert: ReturnType<typeof mock>;
  select: ReturnType<typeof mock>;
  update: ReturnType<typeof mock>;
  transaction?: ReturnType<typeof mock>;
}): Context {
  const authDb = createAuthorizationAwareDb(db);
  return {
    accessChannel: "orpc",
    auth: { api: {} },
    db: authDb,
    headers: new Headers(),
    session,
    actor: physicianActorForTests(session.user.id),
  } as unknown as Context;
}

function createClient(
  db: Parameters<typeof createMockContext>[0]
): HandlerAuditClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db),
  }) as unknown as HandlerAuditClient;
}

async function flushAuditQueue(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("handler-scoped authorization success audits", () => {
  test("clinicalDocuments.sign records patient and encounter scope", async () => {
    const audit = createAuditCapture();

    const docLimit = mock(async () => [documentRecord]);
    const docWhere = mock(() => ({ limit: docLimit }));
    const docFrom = mock(() => ({ where: docWhere }));

    const signedVersion = { ...versionRecord, signedAt: new Date() };
    const versionReturning = mock(async () => [signedVersion]);
    const versionWhere = mock(() => ({ returning: versionReturning }));
    const versionSet = mock(() => ({ where: versionWhere }));
    const update = mock(() => ({ set: versionSet }));

    let selectCall = 0;
    const select = mock(() => {
      selectCall += 1;
      if (selectCall === 1) {
        return { from: docFrom };
      }
      return createEncounterLookupSelect()();
    });

    const client = createClient({
      insert: audit.insert,
      select,
      update,
      transaction: mock(),
    });

    await client.clinicalDocuments.sign({ id: "document-id" });
    await flushAuditQueue();

    expect(audit.auditValues).toHaveBeenCalledWith(
      expect.objectContaining({
        actionCode: PERMISSIONS.CLINICAL_DOCUMENTS_SIGN,
        entityId: "document-id",
        entityType: "clinical_document",
        encounterId: "encounter-id",
        patientId: "patient-id",
        resultCode: "success",
        userId: session.user.id,
      })
    );
  });

  test("ihceBundles.get records bundle, patient, and encounter scope", async () => {
    const audit = createAuditCapture();

    const bundleLimit = mock(async () => [ihceBundleRecord]);
    const bundleWhere = mock(() => ({ limit: bundleLimit }));
    const bundleFrom = mock(() => ({ where: bundleWhere }));

    let selectCall = 0;
    const select = mock(() => {
      selectCall += 1;
      if (selectCall === 1) {
        return { from: bundleFrom };
      }
      return createEncounterLookupSelect()();
    });

    const client = createClient({
      insert: audit.insert,
      select,
      update: mock(),
    });

    await client.ihceBundles.get({ id: "bundle-id" });
    await flushAuditQueue();

    expect(audit.auditValues).toHaveBeenCalledWith(
      expect.objectContaining({
        actionCode: PERMISSIONS.IHCE_READ,
        entityId: "bundle-id",
        entityType: "ihce_bundle",
        encounterId: "encounter-id",
        patientId: "patient-id",
        resultCode: "success",
      })
    );
  });

  test("ripsExports.get records export scope without duplicate middleware audit", async () => {
    const audit = createAuditCapture();

    const exportLimit = mock(async () => [ripsExportRecord]);
    const exportWhere = mock(() => ({ limit: exportLimit }));
    const exportFrom = mock(() => ({ where: exportWhere }));
    const select = mock(() => ({ from: exportFrom }));

    const billingContext = {
      accessChannel: "orpc",
      auth: { api: {} },
      db: {
        insert: audit.insert,
        select,
        update: mock(),
      },
      headers: new Headers(),
      session,
      actor: actorFromRoleMatrix(CLINICAL_ROLES.BILLING, {
        userId: session.user.id,
      }),
    } as unknown as Context;

    const client = createRouterClient(appRouter, {
      context: billingContext,
    }) as unknown as HandlerAuditClient;

    await client.ripsExports.get({ id: "export-id" });
    await flushAuditQueue();

    expect(audit.auditValues).toHaveBeenCalledTimes(1);
    expect(audit.auditValues).toHaveBeenCalledWith(
      expect.objectContaining({
        actionCode: PERMISSIONS.RIPS_READ,
        entityId: "export-id",
        entityType: "rips_export",
        resultCode: "success",
      })
    );
  });

  test("medicationOrders.get records order patient and encounter scope", async () => {
    const audit = createAuditCapture();

    const orderLimit = mock(async () => [medicationOrderRecord]);
    const orderWhere = mock(() => ({ limit: orderLimit }));
    const orderFrom = mock(() => ({ where: orderWhere }));

    let selectCall = 0;
    const select = mock(() => {
      selectCall += 1;
      if (selectCall === 1) {
        return { from: orderFrom };
      }
      return createEncounterLookupSelect()();
    });

    const client = createClient({
      insert: audit.insert,
      select,
      update: mock(),
    });

    await client.medicationOrders.get({ id: "order-id" });
    await flushAuditQueue();

    expect(audit.auditValues).toHaveBeenCalledWith(
      expect.objectContaining({
        actionCode: PERMISSIONS.CLINICAL_RECORDS_READ,
        entityId: "order-id",
        entityType: "medication_order",
        encounterId: "encounter-id",
        patientId: "patient-id",
        resultCode: "success",
      })
    );
  });

  test("medicationOrders.listAdministrations records order patient and encounter scope", async () => {
    const audit = createAuditCapture();

    const offset = mock(async () => []);
    const listLimit = mock(() => ({ offset }));
    const orderBy = mock(() => ({ limit: listLimit }));
    const adminWhere = mock(() => ({ orderBy }));
    const adminFrom = mock(() => ({ where: adminWhere }));

    const totalWhere = mock(async () => [{ value: 0 }]);
    const totalFrom = mock(() => ({ where: totalWhere }));

    const select = mock((projection?: unknown) => {
      if (projection) {
        return { from: totalFrom };
      }
      return { from: adminFrom };
    });

    const client = createClient({
      insert: audit.insert,
      select,
      update: mock(),
    });

    await client.medicationOrders.listAdministrations({
      limit: 10,
      medicationOrderId: "order-id",
      offset: 0,
    });
    await flushAuditQueue();

    expect(audit.auditValues).toHaveBeenCalledWith(
      expect.objectContaining({
        actionCode: PERMISSIONS.CLINICAL_RECORDS_READ,
        entityId: "order-id",
        entityType: "medication_administration",
        encounterId: "encounter-id",
        patientId: "patient-id",
        resultCode: "success",
      })
    );
  });
});
