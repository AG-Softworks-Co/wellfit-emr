import { auditEvent } from "@wellfit-emr/db/schema/clinical";

import type { AuthenticatedContext, Context } from "../context";
import { hashIpAddress } from "./access-context";
import { isPermission, PERMISSIONS, type Permission } from "./permissions";

const PHI_READ_PERMISSIONS: ReadonlySet<Permission> = new Set([
  PERMISSIONS.PATIENTS_READ,
  PERMISSIONS.ENCOUNTERS_READ,
  PERMISSIONS.CLINICAL_RECORDS_READ,
  PERMISSIONS.CLINICAL_DOCUMENTS_READ,
  PERMISSIONS.ATTACHMENTS_READ,
  PERMISSIONS.ATTACHMENTS_DOWNLOAD,
  PERMISSIONS.BILLING_READ,
  PERMISSIONS.RIPS_READ,
  PERMISSIONS.IHCE_READ,
]);

function isPhiReadPermission(permission: string): boolean {
  return isPermission(permission) && PHI_READ_PERMISSIONS.has(permission);
}

export type AuditResultCode = "success" | "denied" | "failed";

export interface RecordAuditEventInput {
  actionCode: string;
  encounterId?: string | null;
  entityId?: string | null;
  entityType: string;
  patientId?: string | null;
  reasonCode?: string | null;
  resultCode: AuditResultCode;
}

/** Permissions that emit automatic success audits after authorized oRPC calls. */
const AUTO_AUDIT_SUCCESS_PERMISSIONS: ReadonlySet<Permission> = new Set([
  ...PHI_READ_PERMISSIONS,
  PERMISSIONS.PATIENTS_WRITE,
  PERMISSIONS.ENCOUNTERS_WRITE,
  PERMISSIONS.CLINICAL_RECORDS_READ,
  PERMISSIONS.CLINICAL_RECORDS_WRITE,
  PERMISSIONS.CLINICAL_DOCUMENTS_WRITE,
  PERMISSIONS.CLINICAL_DOCUMENTS_SIGN,
  PERMISSIONS.ATTACHMENTS_WRITE,
  PERMISSIONS.BILLING_WRITE,
  PERMISSIONS.RIPS_EXPORT,
  PERMISSIONS.IHCE_EXPORT,
  PERMISSIONS.SUPPORT_IMPERSONATE,
  PERMISSIONS.ADMIN_USERS_MANAGE,
]);

export function isAutoAuditSuccessPermission(
  permission: string
): permission is Permission {
  return (
    isPermission(permission) && AUTO_AUDIT_SUCCESS_PERMISSIONS.has(permission)
  );
}

export function entityTypeFromPermission(permission: string): string {
  if (!isPermission(permission)) {
    return "unknown";
  }
  const resource = permission.split(".")[0] ?? "unknown";
  const resourceEntity: Record<string, string> = {
    patients: "patient",
    encounters: "encounter",
    clinical_records: "clinical_record",
    clinical_documents: "clinical_document",
    attachments: "attachment",
    billing: "billing_item",
    rips: "rips_export",
    ihce: "ihce_bundle",
    audit: "audit_event",
    admin: "user",
    support: "user",
  };
  return resourceEntity[resource] ?? resource;
}

/** biome-ignore lint/complexity/noExcessiveCognitiveComplexity: permission-prefix scope matrix */
export function inferAuditScopeFromInput(
  permission: string,
  input: unknown
): Pick<
  RecordAuditEventInput,
  "entityId" | "entityType" | "patientId" | "encounterId"
> {
  const entityType = entityTypeFromPermission(permission);
  if (!input || typeof input !== "object") {
    return { entityType };
  }

  const record = input as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id : undefined;
  const patientId =
    typeof record.patientId === "string" ? record.patientId : undefined;
  const encounterId =
    typeof record.encounterId === "string" ? record.encounterId : undefined;
  const exportId =
    typeof record.exportId === "string" ? record.exportId : undefined;

  if (permission.startsWith("patients.")) {
    const resolvedPatientId = patientId ?? id;
    return {
      entityType,
      entityId: id ?? resolvedPatientId ?? null,
      patientId: resolvedPatientId ?? null,
      encounterId: encounterId ?? null,
    };
  }

  if (permission.startsWith("encounters.")) {
    const resolvedEncounterId = encounterId ?? id;
    return {
      entityType,
      entityId: id ?? resolvedEncounterId ?? null,
      patientId: patientId ?? null,
      encounterId: resolvedEncounterId ?? null,
    };
  }

  if (permission.startsWith("rips.")) {
    return {
      entityType,
      entityId: exportId ?? id ?? null,
      patientId: patientId ?? null,
      encounterId: encounterId ?? null,
    };
  }

  if (permission.startsWith("ihce.")) {
    return {
      entityType,
      entityId: id ?? null,
      patientId: patientId ?? null,
      encounterId: encounterId ?? null,
    };
  }

  if (permission.startsWith("billing.")) {
    return {
      entityType,
      entityId: id ?? null,
      patientId: patientId ?? null,
      encounterId: encounterId ?? null,
    };
  }

  if (permission.startsWith("support.") || permission.startsWith("admin.")) {
    const userId = typeof record.userId === "string" ? record.userId : id;
    return {
      entityType,
      entityId: userId ?? null,
      patientId: patientId ?? null,
      encounterId: encounterId ?? null,
    };
  }

  return {
    entityType,
    entityId: id ?? exportId ?? null,
    patientId: patientId ?? null,
    encounterId: encounterId ?? null,
  };
}

export function resolveAuditUserId(context: Context): string | null {
  return context.session?.user.id ?? null;
}

export function resolveAuditIpHash(context: Context): string | null {
  return context.actor?.hashedIp ?? hashIpAddress(context.clientIp) ?? null;
}

export function resolveAuditChannel(context: Context): string {
  return context.accessChannel ?? "orpc";
}

/**
 * Persists an audit row. `userId` is always taken from the session, never from input.
 */
export async function recordAuditEvent(
  context: Context,
  input: RecordAuditEventInput
): Promise<typeof auditEvent.$inferSelect | null> {
  const userId = resolveAuditUserId(context);
  if (!userId) {
    return null;
  }

  const [created] = await context.db
    .insert(auditEvent)
    .values({
      actionCode: input.actionCode,
      channel: resolveAuditChannel(context),
      encounterId: input.encounterId ?? null,
      entityId: input.entityId ?? null,
      entityType: input.entityType,
      ipHash: resolveAuditIpHash(context),
      occurredAt: new Date(),
      patientId: input.patientId ?? null,
      reasonCode: input.reasonCode ?? null,
      resultCode: input.resultCode,
      userId,
    })
    .returning();

  return created ?? null;
}

/** Fire-and-forget audit write; never throws to callers. */
export function recordAuditEventSafe(
  context: Context,
  input: RecordAuditEventInput
): void {
  recordAuditEvent(context, input).catch((error) => {
    console.error("[audit] failed to record audit event", error);
  });
}

export function recordAuthorizationDenied(
  context: Context,
  permission: string,
  scope?: Partial<RecordAuditEventInput>
): void {
  if (
    !(
      isAutoAuditSuccessPermission(permission) ||
      isPhiReadPermission(permission)
    )
  ) {
    return;
  }

  const inferred = inferAuditScopeFromInput(permission, undefined);
  recordAuditEventSafe(context, {
    actionCode: permission,
    entityType: scope?.entityType ?? inferred.entityType,
    entityId: scope?.entityId ?? inferred.entityId ?? null,
    patientId: scope?.patientId ?? inferred.patientId ?? null,
    encounterId: scope?.encounterId ?? inferred.encounterId ?? null,
    resultCode: "denied",
    reasonCode: scope?.reasonCode ?? "access_denied",
  });
}

export type AuthorizationSuccessScope = Partial<
  Pick<
    RecordAuditEventInput,
    "entityId" | "entityType" | "patientId" | "encounterId"
  >
>;

function mergeAuthorizationSuccessScope(
  permission: string,
  scope?: unknown
): Pick<
  RecordAuditEventInput,
  "entityId" | "entityType" | "patientId" | "encounterId"
> {
  const inferred = inferAuditScopeFromInput(permission, scope);
  if (!scope || typeof scope !== "object" || Array.isArray(scope)) {
    return inferred;
  }

  const explicit = scope as AuthorizationSuccessScope;
  return {
    entityType: explicit.entityType ?? inferred.entityType,
    entityId: explicit.entityId ?? inferred.entityId ?? null,
    patientId: explicit.patientId ?? inferred.patientId ?? null,
    encounterId: explicit.encounterId ?? inferred.encounterId ?? null,
  };
}

export function recordAuthorizationSuccess(
  context: AuthenticatedContext,
  permission: Permission,
  scope?: unknown | AuthorizationSuccessScope
): void {
  if (!isAutoAuditSuccessPermission(permission)) {
    return;
  }

  const merged = mergeAuthorizationSuccessScope(permission, scope);
  recordAuditEventSafe(context, {
    actionCode: permission,
    entityType: merged.entityType,
    entityId: merged.entityId ?? null,
    patientId: merged.patientId ?? null,
    encounterId: merged.encounterId ?? null,
    resultCode: "success",
  });
}

/** Wraps handler work and records a failed audit row when the operation throws. */
export async function withAudit<T>(
  context: AuthenticatedContext,
  input: RecordAuditEventInput,
  fn: () => Promise<T>
): Promise<T> {
  try {
    const result = await fn();
    recordAuditEventSafe(context, { ...input, resultCode: "success" });
    return result;
  } catch (error) {
    recordAuditEventSafe(context, {
      ...input,
      resultCode: "failed",
      reasonCode: input.reasonCode ?? "operation_failed",
    });
    throw error;
  }
}
