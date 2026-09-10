import { encounter } from "@ibt-his-platform/db/schema/clinical";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";

import type { Context } from "../context";
import {
  type ActorAccessContext,
  actorHasPermission,
} from "../security/access-context";
import { recordAuditEventSafe } from "../security/audit";
import {
  requireEncounterAccess,
  requirePatientAccess,
  requirePatientListScope,
  requirePermission,
} from "../security/authorize";
import { PERMISSIONS, type Permission } from "../security/permissions";

/** Matches `authorize.ts` client-safe denial message. */
export const CHAT_ACCESS_DENIED_MESSAGE = "Access denied.";

export interface ChatToolScope {
  encounterId?: string;
  patientId?: string;
}

type ChatToolAuthKind =
  | "none"
  | "permission"
  | "patient_list"
  | "patient_read"
  | "patient_write"
  | "encounter_write";

export interface ChatToolAuthRule {
  kind: ChatToolAuthKind;
  permission?: Permission;
  resolveScope?: (
    input: unknown,
    selectedPatientId?: string | null
  ) => ChatToolScope;
}

function scopeFromPatientInput(
  input: unknown,
  fallbackPatientId?: string | null
): ChatToolScope {
  if (!input || typeof input !== "object") {
    return { patientId: fallbackPatientId ?? undefined };
  }
  const record = input as Record<string, unknown>;
  return {
    patientId:
      typeof record.patientId === "string"
        ? record.patientId
        : (fallbackPatientId ?? undefined),
    encounterId:
      typeof record.encounterId === "string" ? record.encounterId : undefined,
  };
}

function scopeFromEncounterInput(
  input: unknown,
  fallbackPatientId?: string | null
): ChatToolScope {
  if (!input || typeof input !== "object") {
    return { patientId: fallbackPatientId ?? undefined };
  }
  const record = input as Record<string, unknown>;
  return {
    encounterId:
      typeof record.encounterId === "string" ? record.encounterId : undefined,
    patientId:
      typeof record.patientId === "string"
        ? record.patientId
        : (fallbackPatientId ?? undefined),
  };
}

function scopeFromSelectedPatient(
  _input: unknown,
  selectedPatientId?: string | null
): ChatToolScope {
  return { patientId: selectedPatientId ?? undefined };
}

/** Per-tool RBAC for AI chat (`POST /api/chat`). */
export const CHAT_TOOL_AUTH_RULES: Record<string, ChatToolAuthRule> = {
  /*
    Consultar un padron no es leer PHI: son codigos publicos del MINSA y del
    INEI. Pero tampoco es para cualquiera —quien no documenta no necesita el
    CIE-10— asi que se pide el mismo permiso que para leer lo clinico.
  */
  search_peru_catalog: {
    kind: "permission",
    permission: PERMISSIONS.CLINICAL_RECORDS_READ,
  },
  list_peru_catalogs: {
    kind: "permission",
    permission: PERMISSIONS.CLINICAL_RECORDS_READ,
  },
  search_patients: {
    kind: "patient_list",
    permission: PERMISSIONS.PATIENTS_READ,
  },
  get_patient: {
    kind: "patient_read",
    permission: PERMISSIONS.PATIENTS_READ,
    resolveScope: scopeFromPatientInput,
  },
  get_patient_timeline: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_RECORDS_READ,
    resolveScope: scopeFromPatientInput,
  },
  clinical_safety_check: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_RECORDS_READ,
    resolveScope: scopeFromPatientInput,
  },
  get_patient_encounters: {
    kind: "patient_read",
    permission: PERMISSIONS.ENCOUNTERS_READ,
    resolveScope: scopeFromPatientInput,
  },
  get_patient_diagnoses: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_RECORDS_READ,
    resolveScope: scopeFromPatientInput,
  },
  get_patient_allergies: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_RECORDS_READ,
    resolveScope: scopeFromPatientInput,
  },
  get_patient_observations: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_RECORDS_READ,
    resolveScope: scopeFromPatientInput,
  },
  get_patient_medications: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_RECORDS_READ,
    resolveScope: scopeFromPatientInput,
  },
  get_patient_procedures: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_RECORDS_READ,
    resolveScope: scopeFromPatientInput,
  },
  create_diagnosis: {
    kind: "encounter_write",
    permission: PERMISSIONS.CLINICAL_RECORDS_WRITE,
    resolveScope: scopeFromEncounterInput,
  },
  create_observation: {
    kind: "encounter_write",
    permission: PERMISSIONS.CLINICAL_RECORDS_WRITE,
    resolveScope: scopeFromEncounterInput,
  },
  create_procedure: {
    kind: "encounter_write",
    permission: PERMISSIONS.CLINICAL_RECORDS_WRITE,
    resolveScope: scopeFromEncounterInput,
  },
  create_medication_order: {
    kind: "patient_write",
    permission: PERMISSIONS.CLINICAL_RECORDS_WRITE,
    resolveScope: scopeFromPatientInput,
  },
  get_active_encounter: {
    kind: "patient_read",
    permission: PERMISSIONS.ENCOUNTERS_READ,
    resolveScope: scopeFromPatientInput,
  },
  list_clinical_documents: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_DOCUMENTS_READ,
    resolveScope: scopeFromPatientInput,
  },
  get_clinical_document: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_DOCUMENTS_READ,
    resolveScope: scopeFromSelectedPatient,
  },
  draft_clinical_document: {
    kind: "patient_write",
    permission: PERMISSIONS.CLINICAL_DOCUMENTS_WRITE,
    resolveScope: scopeFromPatientInput,
  },
  list_service_requests: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_RECORDS_READ,
    resolveScope: scopeFromPatientInput,
  },
  create_service_request: {
    kind: "patient_write",
    permission: PERMISSIONS.CLINICAL_RECORDS_WRITE,
    resolveScope: scopeFromPatientInput,
  },
  get_diagnostic_report: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_RECORDS_READ,
    resolveScope: scopeFromSelectedPatient,
  },
  create_interconsultation: {
    kind: "encounter_write",
    permission: PERMISSIONS.CLINICAL_RECORDS_WRITE,
    resolveScope: scopeFromEncounterInput,
  },
  create_incapacity_certificate: {
    kind: "patient_write",
    permission: PERMISSIONS.CLINICAL_RECORDS_WRITE,
    resolveScope: scopeFromPatientInput,
  },
  list_consents: {
    kind: "patient_read",
    permission: PERMISSIONS.PATIENTS_READ,
    resolveScope: scopeFromPatientInput,
  },
  list_attachments: {
    kind: "patient_read",
    permission: PERMISSIONS.ATTACHMENTS_READ,
    resolveScope: scopeFromPatientInput,
  },
  list_patient_documents: {
    kind: "patient_read",
    permission: PERMISSIONS.ATTACHMENTS_READ,
    resolveScope: scopeFromPatientInput,
  },
  get_patient_document_summary: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_DOCUMENTS_READ,
    resolveScope: scopeFromSelectedPatient,
  },
  get_patient_document_text: {
    kind: "patient_read",
    permission: PERMISSIONS.CLINICAL_DOCUMENTS_READ,
    resolveScope: scopeFromSelectedPatient,
  },
  list_practitioners: {
    kind: "permission",
    permission: PERMISSIONS.PATIENTS_READ,
  },
  pick_date: { kind: "none" },
  pick_practitioner: { kind: "none" },
  pick_encounter: {
    kind: "patient_read",
    permission: PERMISSIONS.ENCOUNTERS_READ,
    resolveScope: scopeFromSelectedPatient,
  },
};

export function actorCanReadClinicalRecords(
  actor: ActorAccessContext
): boolean {
  return actorHasPermission(actor, PERMISSIONS.CLINICAL_RECORDS_READ);
}

export function actorCanReadClinicalDocuments(
  actor: ActorAccessContext
): boolean {
  return actorHasPermission(actor, PERMISSIONS.CLINICAL_DOCUMENTS_READ);
}

export function actorCanReadEncounters(actor: ActorAccessContext): boolean {
  return actorHasPermission(actor, PERMISSIONS.ENCOUNTERS_READ);
}

export function actorCanReadAttachments(actor: ActorAccessContext): boolean {
  return actorHasPermission(actor, PERMISSIONS.ATTACHMENTS_READ);
}

/** Never expose NOT_FOUND resource messages in tool results (oRPC/Hono parity). */
export function formatAuthFailure(error: unknown): string {
  if (error instanceof ORPCError) {
    if (
      error.code === "FORBIDDEN" ||
      error.code === "UNAUTHORIZED" ||
      error.code === "NOT_FOUND" ||
      error.code === "BAD_REQUEST"
    ) {
      return CHAT_ACCESS_DENIED_MESSAGE;
    }
    return error.message;
  }
  return CHAT_ACCESS_DENIED_MESSAGE;
}

function siteIdFromToolInput(input: unknown): string | undefined {
  if (!input || typeof input !== "object") {
    return;
  }
  const siteId = (input as Record<string, unknown>).siteId;
  return typeof siteId === "string" ? siteId : undefined;
}

async function encounterBelongsToPatient(
  context: Context,
  encounterId: string,
  patientId: string
): Promise<boolean> {
  const [row] = await context.db
    .select({ patientId: encounter.patientId })
    .from(encounter)
    .where(eq(encounter.id, encounterId))
    .limit(1);

  return row?.patientId === patientId;
}

function recordChatToolDenied(
  context: Context,
  input: {
    toolName: string;
    permission?: Permission;
    patientId?: string | null;
    encounterId?: string | null;
    reasonCode: string;
  }
): void {
  recordAuditEventSafe(context, {
    actionCode: input.permission ?? `ai_chat.tool.${input.toolName}`,
    entityType: "ai_chat_tool",
    entityId: input.toolName,
    patientId: input.patientId ?? null,
    encounterId: input.encounterId ?? null,
    resultCode: "denied",
    reasonCode: input.reasonCode,
  });
}

function denyChatTool(
  context: Context | undefined,
  input: {
    toolName: string;
    permission?: Permission;
    scope: ChatToolScope;
    reasonCode: string;
  }
): { ok: false; error: string } {
  if (context?.session) {
    recordChatToolDenied(context, {
      toolName: input.toolName,
      permission: input.permission,
      patientId: input.scope.patientId ?? null,
      encounterId: input.scope.encounterId ?? null,
      reasonCode: input.reasonCode,
    });
  }
  return { ok: false, error: CHAT_ACCESS_DENIED_MESSAGE };
}

function resolveChatToolErrorReasonCode(error: unknown): string {
  if (error instanceof ORPCError) {
    if (error.code === "NOT_FOUND") {
      return "resource_not_found";
    }
    if (error.code === "UNAUTHORIZED") {
      return "unauthenticated";
    }
    if (error.code === "BAD_REQUEST") {
      return "list_scope";
    }
  }
  return "access_denied";
}

async function validateChatToolPatientScope(
  context: Context,
  selectedPatientId: string | null | undefined,
  scope: ChatToolScope,
  toolName: string,
  permission?: Permission
): Promise<{ ok: false; error: string } | null> {
  if (
    selectedPatientId &&
    scope.patientId &&
    scope.patientId !== selectedPatientId
  ) {
    return denyChatTool(context, {
      toolName,
      permission,
      scope,
      reasonCode: "patient_scope",
    });
  }

  if (selectedPatientId && scope.encounterId) {
    const belongs = await encounterBelongsToPatient(
      context,
      scope.encounterId,
      selectedPatientId
    );
    if (!belongs) {
      return denyChatTool(context, {
        toolName,
        permission,
        scope,
        reasonCode: "encounter_patient_scope",
      });
    }
  }

  return null;
}

async function executeChatToolAuthRule(
  context: Context,
  rule: ChatToolAuthRule,
  scope: ChatToolScope,
  patientId: string | undefined,
  toolName: string,
  input: unknown
): Promise<{ ok: false; error: string } | null> {
  const permission = rule.permission;

  switch (rule.kind) {
    case "permission": {
      if (!permission) {
        return denyChatTool(context, {
          toolName,
          scope,
          reasonCode: "missing_permission",
        });
      }
      await requirePermission(context, permission);
      return null;
    }
    case "patient_list": {
      await requirePatientListScope(context, {
        siteId: siteIdFromToolInput(input),
      });
      return null;
    }
    case "patient_read": {
      if (!(patientId && permission)) {
        return denyChatTool(context, {
          toolName,
          permission,
          scope,
          reasonCode: "missing_scope",
        });
      }
      await requirePatientAccess(context, patientId, "read");
      await requirePermission(context, permission);
      return null;
    }
    case "patient_write": {
      if (!(patientId && permission)) {
        return denyChatTool(context, {
          toolName,
          permission,
          scope,
          reasonCode: "missing_scope",
        });
      }
      await requirePatientAccess(context, patientId, "write");
      await requirePermission(context, permission);
      return null;
    }
    case "encounter_write": {
      if (!(scope.encounterId && permission)) {
        return denyChatTool(context, {
          toolName,
          permission,
          scope,
          reasonCode: "missing_scope",
        });
      }
      await requireEncounterAccess(context, scope.encounterId, "write");
      await requirePermission(context, permission);
      return null;
    }
    default:
      return denyChatTool(context, {
        toolName,
        permission,
        scope,
        reasonCode: "invalid_rule",
      });
  }
}

/**
 * Authorize a chat tool using `authorize.ts` (patient/encounter chain + permission).
 * Returns a client-safe error object when denied.
 */
export async function assertChatToolAuthorized(
  context: Context | undefined,
  toolName: string,
  input: unknown,
  selectedPatientId?: string | null
): Promise<{ ok: true } | { ok: false; error: string }> {
  const rule = CHAT_TOOL_AUTH_RULES[toolName];
  if (!rule) {
    return denyChatTool(context, {
      toolName,
      scope: { patientId: selectedPatientId ?? undefined },
      reasonCode: "unknown_tool",
    });
  }

  if (rule.kind === "none") {
    return { ok: true };
  }

  if (!context?.session) {
    return denyChatTool(context, {
      toolName,
      permission: rule.permission,
      scope: { patientId: selectedPatientId ?? undefined },
      reasonCode: "unauthenticated",
    });
  }

  const scope = rule.resolveScope?.(input, selectedPatientId) ?? {
    patientId: selectedPatientId ?? undefined,
  };

  const permission = rule.permission;

  const scopeError = await validateChatToolPatientScope(
    context,
    selectedPatientId,
    scope,
    toolName,
    permission
  );
  if (scopeError) {
    return scopeError;
  }

  const patientId = scope.patientId ?? selectedPatientId ?? undefined;

  try {
    const ruleError = await executeChatToolAuthRule(
      context,
      rule,
      scope,
      patientId,
      toolName,
      input
    );
    if (ruleError) {
      return ruleError;
    }

    return { ok: true };
  } catch (error) {
    if (
      error instanceof ORPCError &&
      error.code === "FORBIDDEN" &&
      context.session
    ) {
      // authorize.ts already recorded denial via recordAuthorizationDenied.
      return { ok: false, error: formatAuthFailure(error) };
    }

    if (context.session) {
      recordChatToolDenied(context, {
        toolName,
        permission,
        patientId: patientId ?? selectedPatientId ?? null,
        encounterId: scope.encounterId ?? null,
        reasonCode: resolveChatToolErrorReasonCode(error),
      });
    }

    return { ok: false, error: formatAuthFailure(error) };
  }
}
