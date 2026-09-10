import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";

import type { Context } from "../context";
import * as auditModule from "../security/audit";
import * as authorizeModule from "../security/authorize";
import { actorFromRoleMatrix } from "../security/authorize";
import * as patientHorizontalScope from "../security/patient-horizontal-scope";
import { CLINICAL_ROLES, PERMISSIONS } from "../security/permissions";
import {
  createAuditAwareInsert,
  createAuditAwareSelect,
  mockPatientCareSiteLinks,
} from "../test-utils";
import { createMedicalTools, UI_TOOLS } from "./agent";
import {
  assertChatToolAuthorized,
  CHAT_ACCESS_DENIED_MESSAGE,
  CHAT_TOOL_AUTH_RULES,
  formatAuthFailure,
} from "./chat-tool-auth";

const patientId = "patient-123";
const encounterId = "encounter-456";

function createPatientLookupDb(exists = true): Context["db"] {
  const limit = async () => (exists ? [{ id: patientId }] : []);
  const where = () => ({ limit });
  const from = () => ({ where });
  const select = () => ({ from });
  return { select } as unknown as Context["db"];
}

function createEncounterLookupDb(
  patientMatch = true,
  siteId = "site-1"
): Context["db"] {
  const limit = async () =>
    patientMatch
      ? [{ id: encounterId, patientId, siteId, siteOrganizationId: "org-1" }]
      : [];
  const where = () => ({ limit });
  const innerJoin = () => ({ where });
  const from = () => ({ innerJoin, where });
  const select = () => ({ from });
  return { select } as unknown as Context["db"];
}

/** Encounter row belongs to a different patient (BOLA). */
function createEncounterBolaDb(
  otherPatientId = "patient-other"
): Context["db"] {
  const limit = async () => [{ patientId: otherPatientId }];
  const where = () => ({ limit });
  const from = () => ({ where });
  const select = () => ({ from });
  return { select } as unknown as Context["db"];
}

function createChatContext(
  actor: ReturnType<typeof actorFromRoleMatrix>,
  db: Context["db"]
): Context {
  const dbMock = db as Context["db"] & {
    insert?: ReturnType<typeof createAuditAwareInsert>;
    select?: (projection?: unknown) => unknown;
  };

  return {
    accessChannel: "ai-chat",
    actor,
    auth: { api: {} },
    db: {
      ...db,
      insert: createAuditAwareInsert(dbMock.insert),
      select: createAuditAwareSelect(dbMock.select ?? (() => undefined)),
    } as unknown as Context["db"],
    headers: new Headers(),
    session: {
      user: {
        id: actor.userId,
        email: "test@ibt-his.local",
        name: "Test",
      },
    },
  } as Context;
}

describe("CHAT_TOOL_AUTH_RULES", () => {
  test("covers every createMedicalTools and UI_TOOLS key", () => {
    const medicalToolNames = Object.keys(
      createMedicalTools({} as Context["db"])
    );
    const uiToolNames = Object.keys(UI_TOOLS);
    for (const toolName of [...medicalToolNames, ...uiToolNames]) {
      expect(CHAT_TOOL_AUTH_RULES[toolName]).toBeDefined();
    }
  });
});

describe("formatAuthFailure", () => {
  test("maps NOT_FOUND to generic access denied message", () => {
    const error = new ORPCError("NOT_FOUND", { message: "Patient not found." });
    expect(formatAuthFailure(error)).toBe(CHAT_ACCESS_DENIED_MESSAGE);
  });

  test("maps BAD_REQUEST list scope to generic access denied message", () => {
    const error = new ORPCError("BAD_REQUEST", { message: "Provide siteId." });
    expect(formatAuthFailure(error)).toBe(CHAT_ACCESS_DENIED_MESSAGE);
  });
});

const listScopeSpies: ReturnType<typeof spyOn>[] = [];
const auditSpies: ReturnType<typeof spyOn>[] = [];

function trackListScopeSpy<T extends ReturnType<typeof spyOn>>(spy: T): T {
  listScopeSpies.push(spy);
  return spy;
}

function trackAuditSpy<T extends ReturnType<typeof spyOn>>(spy: T): T {
  auditSpies.push(spy);
  return spy;
}

afterEach(() => {
  for (const restore of listScopeSpies.splice(0)) {
    restore.mockRestore();
  }
  for (const restore of auditSpies.splice(0)) {
    restore.mockRestore();
  }
});

function createPatientSearchDb(rows: { id: string }[]): Context["db"] {
  const limit = async () => rows;
  const orderBy = () => ({ limit });
  const where = () => ({ orderBy });
  const from = () => ({ where });
  const select = () => ({ from });
  return { select } as unknown as Context["db"];
}

function createPatientDocumentScopeDb(
  scopeRow: { patientId: string } | null
): Context["db"] {
  const limit = async () => (scopeRow ? [scopeRow] : []);
  const where = () => ({ limit });
  const from = () => ({ where });
  const select = () => ({ from });
  return { select } as unknown as Context["db"];
}

describe("search_patients — horizontal list scope", () => {
  test("site-bound actor authorizes and scopes query to assigned sites", async () => {
    const nurse = actorFromRoleMatrix(CLINICAL_ROLES.NURSE, {
      siteId: "site-a",
      userId: "nurse-site-a",
    });
    const context = createChatContext(nurse, createPatientSearchDb([]));

    trackListScopeSpy(
      spyOn(authorizeModule, "requirePatientListScope").mockResolvedValue({
        siteIds: ["site-a"],
        organizationId: null,
      })
    );
    trackListScopeSpy(
      spyOn(
        patientHorizontalScope,
        "patientInListScopeCondition"
      ).mockReturnValue(eq({} as never, {} as never))
    );

    const auth = await assertChatToolAuthorized(
      context,
      "search_patients",
      { search: "Ada" },
      null
    );
    expect(auth).toEqual({ ok: true });
    expect(authorizeModule.requirePatientListScope).toHaveBeenCalledWith(
      context,
      {}
    );

    const tools = createMedicalTools(context.db, { securityContext: context });
    const result = await tools.search_patients.execute?.(
      { search: "Ada" },
      {} as never
    );
    expect(result).toEqual([]);
    expect(
      patientHorizontalScope.patientInListScopeCondition
    ).toHaveBeenCalledWith(context.db, {
      siteIds: ["site-a"],
      organizationId: null,
    });
  });

  test("org-wide actor with organizationId applies organization filter", async () => {
    const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
      siteId: null,
      userId: "physician-org",
    });
    physician.organizationId = "org-1";
    const context = createChatContext(
      physician,
      createPatientSearchDb([{ id: "patient-in-org" }])
    );

    trackListScopeSpy(
      spyOn(authorizeModule, "requirePatientListScope").mockResolvedValue({
        siteIds: null,
        organizationId: "org-1",
      })
    );
    trackListScopeSpy(
      spyOn(
        patientHorizontalScope,
        "patientInListScopeCondition"
      ).mockReturnValue(eq({} as never, {} as never))
    );

    const auth = await assertChatToolAuthorized(
      context,
      "search_patients",
      { search: "Ada" },
      null
    );
    expect(auth).toEqual({ ok: true });

    const tools = createMedicalTools(context.db, { securityContext: context });
    const result = await tools.search_patients.execute?.(
      { search: "Ada" },
      {} as never
    );
    expect(result).toHaveLength(1);
    expect(
      patientHorizontalScope.patientInListScopeCondition
    ).toHaveBeenCalledWith(context.db, {
      siteIds: null,
      organizationId: "org-1",
    });
  });

  test("actor without sufficient list scope is denied before global listing", async () => {
    const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
      siteId: null,
      userId: "physician-no-org",
    });
    const context = createChatContext(physician, createPatientSearchDb([]));
    const recordSpy = trackAuditSpy(
      spyOn(auditModule, "recordAuditEventSafe").mockImplementation(
        () => undefined
      )
    );

    trackListScopeSpy(
      spyOn(authorizeModule, "requirePatientListScope").mockRejectedValue(
        new ORPCError("BAD_REQUEST", { message: "Provide siteId." })
      )
    );
    trackListScopeSpy(
      spyOn(patientHorizontalScope, "patientInListScopeCondition")
    );

    const auth = await assertChatToolAuthorized(
      context,
      "search_patients",
      { search: "Ada" },
      null
    );
    expect(auth).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
    expect(recordSpy).toHaveBeenCalledWith(
      context,
      expect.objectContaining({
        reasonCode: "list_scope",
        resultCode: "denied",
        entityId: "search_patients",
      })
    );

    const tools = createMedicalTools(context.db, { securityContext: context });
    const result = await tools.search_patients.execute?.(
      { search: "Ada" },
      {} as never
    );
    expect(result).toEqual({
      error: CHAT_ACCESS_DENIED_MESSAGE,
      success: false,
    });
    expect(
      patientHorizontalScope.patientInListScopeCondition
    ).not.toHaveBeenCalled();
  });
});

describe("assertChatToolAuthorized — audit on deny", () => {
  const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
    userId: "physician-audit",
  });

  test("records audit when encounter does not belong to selected patient", async () => {
    const recordSpy = trackAuditSpy(
      spyOn(auditModule, "recordAuditEventSafe").mockImplementation(
        () => undefined
      )
    );
    const context = createChatContext(physician, createEncounterBolaDb());
    const result = await assertChatToolAuthorized(
      context,
      "create_diagnosis",
      { encounterId },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
    expect(recordSpy).toHaveBeenCalledWith(
      context,
      expect.objectContaining({
        actionCode: PERMISSIONS.CLINICAL_RECORDS_WRITE,
        entityId: "create_diagnosis",
        entityType: "ai_chat_tool",
        encounterId,
        patientId,
        reasonCode: "encounter_patient_scope",
        resultCode: "denied",
      })
    );
  });
});

describe("assertChatToolAuthorized — reception", () => {
  const reception = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION, {
    userId: "reception-user",
  });

  beforeEach(() => {
    trackListScopeSpy(mockPatientCareSiteLinks([]));
  });

  test("denies patient encounters read", async () => {
    // Admision no tiene alcance clinico: tampoco a traves del chat.
    const context = createChatContext(reception, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient_encounters",
      { patientId },
      patientId
    );
    expect(result.ok).toBe(false);
  });

  test("allows patient demographics read", async () => {
    const context = createChatContext(reception, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient",
      { patientId },
      patientId
    );
    expect(result).toEqual({ ok: true });
  });

  test("denies clinical allergies read", async () => {
    const context = createChatContext(reception, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient_allergies",
      { patientId },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("denies clinical write via diagnosis", async () => {
    const context = createChatContext(reception, createEncounterLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "create_diagnosis",
      { encounterId },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("denies patient document metadata list without attachments.read", async () => {
    const context = createChatContext(reception, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "list_patient_documents",
      { patientId },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("denies patient document summary without clinical_documents.read", async () => {
    const context = createChatContext(reception, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient_document_summary",
      { documentId: "doc-1" },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("denies patient document text without clinical_documents.read", async () => {
    const context = createChatContext(reception, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient_document_text",
      { documentId: "doc-1" },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });
});

describe("assertChatToolAuthorized — billing", () => {
  const billing = actorFromRoleMatrix(CLINICAL_ROLES.BILLING, {
    userId: "billing-user",
  });

  beforeEach(() => {
    trackListScopeSpy(mockPatientCareSiteLinks([]));
  });

  /**
   * Consultar el CIE-10 del MINSA es leer un código público, pero pedirlo
   * exige el permiso clínico: quien factura no documenta, y darle el buscador
   * de diagnósticos le pondría a mano un vocabulario que no le toca escribir.
   */
  test("denies Peru catalog search", async () => {
    const context = createChatContext(billing, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "search_peru_catalog",
      { search: "J18" },
      patientId
    );
    expect(result).not.toEqual({ ok: true });
  });

  test("denies clinical allergies read", async () => {
    const context = createChatContext(billing, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient_allergies",
      { patientId },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("denies medication order write", async () => {
    const context = createChatContext(billing, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "create_medication_order",
      { patientId, encounterId },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("denies clinical documents list", async () => {
    const context = createChatContext(billing, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "list_clinical_documents",
      { patientId },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("allows patient document metadata list with attachments.read", async () => {
    const context = createChatContext(billing, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "list_patient_documents",
      { patientId },
      patientId
    );
    expect(result).toEqual({ ok: true });
  });

  test("denies patient document summary without clinical_documents.read", async () => {
    const context = createChatContext(billing, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient_document_summary",
      { documentId: "doc-1" },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("denies patient document text without clinical_documents.read", async () => {
    const context = createChatContext(billing, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient_document_text",
      { documentId: "doc-1" },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });
});

describe("assertChatToolAuthorized — physician", () => {
  const physician = {
    ...actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
      userId: "physician-user",
    }),
    organizationId: "org-1",
  };

  beforeEach(() => {
    trackListScopeSpy(mockPatientCareSiteLinks([]));
  });

  test("allows clinical allergies read", async () => {
    const context = createChatContext(physician, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient_allergies",
      { patientId },
      patientId
    );
    expect(result).toEqual({ ok: true });
  });

  test("allows diagnosis write when encounter belongs to patient", async () => {
    const context = createChatContext(physician, createEncounterLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "create_diagnosis",
      { encounterId },
      patientId
    );
    expect(result).toEqual({ ok: true });
  });

  test("denies diagnosis write when encounter belongs to another patient (BOLA)", async () => {
    const context = createChatContext(physician, createEncounterBolaDb());
    const result = await assertChatToolAuthorized(
      context,
      "create_diagnosis",
      { encounterId },
      patientId
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("maps missing patient NOT_FOUND to generic denial message", async () => {
    const context = createChatContext(physician, createPatientLookupDb(false));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient_allergies",
      { patientId: "missing-patient" },
      "missing-patient"
    );
    expect(result).toEqual({ ok: false, error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("allows patient document metadata list", async () => {
    const context = createChatContext(physician, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "list_patient_documents",
      { patientId },
      patientId
    );
    expect(result).toEqual({ ok: true });
  });

  test("allows patient document summary read", async () => {
    const context = createChatContext(physician, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient_document_summary",
      { documentId: "doc-1" },
      patientId
    );
    expect(result).toEqual({ ok: true });
  });

  test("allows patient document extracted text read", async () => {
    const context = createChatContext(physician, createPatientLookupDb(true));
    const result = await assertChatToolAuthorized(
      context,
      "get_patient_document_text",
      { documentId: "doc-1" },
      patientId
    );
    expect(result).toEqual({ ok: true });
  });
});

describe("patient document tools — execute scope", () => {
  const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
    userId: "physician-doc-exec",
  });

  beforeEach(() => {
    trackListScopeSpy(mockPatientCareSiteLinks([]));
  });

  test("get_patient_document_summary denies missing document without enumeration", async () => {
    const recordSpy = trackAuditSpy(
      spyOn(auditModule, "recordAuditEventSafe").mockImplementation(
        () => undefined
      )
    );
    const context = createChatContext(
      physician,
      createPatientDocumentScopeDb(null)
    );
    trackListScopeSpy(
      spyOn(authorizeModule, "requirePatientAccess").mockResolvedValue(
        physician
      )
    );
    trackListScopeSpy(
      spyOn(authorizeModule, "requirePermission").mockResolvedValue(physician)
    );
    const tools = createMedicalTools(context.db, {
      securityContext: context,
      selectedPatientId: patientId,
    });
    const result = await tools.get_patient_document_summary.execute?.(
      {
        documentId: "missing-doc",
      },
      {} as never
    );
    expect(result).toEqual({ error: CHAT_ACCESS_DENIED_MESSAGE });
    expect(recordSpy).toHaveBeenCalledWith(
      context,
      expect.objectContaining({
        actionCode: PERMISSIONS.CLINICAL_DOCUMENTS_READ,
        entityType: "ai_chat_tool",
        entityId: "get_patient_document_summary",
        patientId,
        reasonCode: "document_not_found",
        resultCode: "denied",
      })
    );
  });

  test("get_patient_document_summary denies wrong-patient document without enumeration", async () => {
    const context = createChatContext(
      physician,
      createPatientDocumentScopeDb({ patientId: "patient-other" })
    );
    trackListScopeSpy(
      spyOn(authorizeModule, "requirePatientAccess").mockResolvedValue(
        physician
      )
    );
    trackListScopeSpy(
      spyOn(authorizeModule, "requirePermission").mockResolvedValue(physician)
    );
    const tools = createMedicalTools(context.db, {
      securityContext: context,
      selectedPatientId: patientId,
    });
    const result = await tools.get_patient_document_summary.execute?.(
      {
        documentId: "doc-other-patient",
      },
      {} as never
    );
    expect(result).toEqual({ error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("get_patient_document_text denies missing document without enumeration", async () => {
    const context = createChatContext(
      physician,
      createPatientDocumentScopeDb(null)
    );
    trackListScopeSpy(
      spyOn(authorizeModule, "requirePatientAccess").mockResolvedValue(
        physician
      )
    );
    trackListScopeSpy(
      spyOn(authorizeModule, "requirePermission").mockResolvedValue(physician)
    );
    const tools = createMedicalTools(context.db, {
      securityContext: context,
      selectedPatientId: patientId,
    });
    const result = await tools.get_patient_document_text.execute?.(
      {
        documentId: "missing-doc",
      },
      {} as never
    );
    expect(result).toEqual({ error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("get_patient_document_text denies wrong-patient document without enumeration", async () => {
    const context = createChatContext(
      physician,
      createPatientDocumentScopeDb({ patientId: "patient-other" })
    );
    trackListScopeSpy(
      spyOn(authorizeModule, "requirePatientAccess").mockResolvedValue(
        physician
      )
    );
    trackListScopeSpy(
      spyOn(authorizeModule, "requirePermission").mockResolvedValue(physician)
    );
    const tools = createMedicalTools(context.db, {
      securityContext: context,
      selectedPatientId: patientId,
    });
    const result = await tools.get_patient_document_text.execute?.(
      {
        documentId: "doc-other-patient",
      },
      {} as never
    );
    expect(result).toEqual({ error: CHAT_ACCESS_DENIED_MESSAGE });
  });

  test("execute maps ORPC auth errors to generic denial when securityContext is set", async () => {
    const throwDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: () => {
              throw new ORPCError("FORBIDDEN", {
                message: "secret forbidden detail",
              });
            },
          }),
        }),
      }),
    } as unknown as Context["db"];
    const context = createChatContext(physician, throwDb);
    trackListScopeSpy(
      spyOn(authorizeModule, "requirePatientAccess").mockResolvedValue(
        physician
      )
    );
    trackListScopeSpy(
      spyOn(authorizeModule, "requirePermission").mockResolvedValue(physician)
    );
    const tools = createMedicalTools(context.db, {
      securityContext: context,
      selectedPatientId: patientId,
    });
    const result = (await tools.get_patient_allergies.execute?.(
      { patientId },
      {} as never
    )) as unknown;
    expect(result).toEqual({
      error: CHAT_ACCESS_DENIED_MESSAGE,
      success: false,
    });
  });
});
