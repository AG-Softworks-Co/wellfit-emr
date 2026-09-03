import { auditEvent } from "@ibt-his-platform/db/schema/clinical";
import { and, asc, desc, eq, isNotNull } from "drizzle-orm";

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
  PERMISSIONS.RIPS_SYNC,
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

const AUDIT_SEQUENCE_CONFLICT_MAX_RETRIES = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function getErrorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === "string") {
    return error;
  }

  return "";
}

function isAuditSequenceConflict(error: unknown, depth = 0): boolean {
  if (depth > 3) {
    return false;
  }

  const text = getErrorText(error).toLowerCase();
  if (
    text.includes("audit_event_sequence_unique_idx") ||
    (text.includes("unique") && text.includes("sequence_number"))
  ) {
    return true;
  }

  if (!isRecord(error)) {
    return false;
  }

  const code = typeof error.code === "string" ? error.code.toLowerCase() : "";
  if (code.includes("sqlite_constraint") && text.includes("unique")) {
    return true;
  }

  return isAuditSequenceConflict(error.cause, depth + 1);
}

/**
 * Cola de escritura de la cadena de auditoria.
 *
 * `sequenceNumber` se calcula leyendo el maximo y sumando uno, asi que dos
 * escrituras concurrentes computan el mismo valor y una viola el indice unico.
 * Los reintentos lo mitigaban pero no lo evitaban: bajo rafaga —el seed, o un
 * pico de peticiones— se agotaban los tres intentos y la operacion caia entera.
 *
 * Serializar es la garantia, no el reintento. El coste es que las escrituras de
 * auditoria de este proceso van una detras de otra, que es exactamente lo que
 * una cadena encadenada por hash necesita: su orden es su semantica. Los
 * reintentos se conservan para una segunda instancia escribiendo en la misma
 * base.
 */
let auditWriteQueue: Promise<unknown> = Promise.resolve();

function enqueueAuditWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = auditWriteQueue.then(task, task);
  // La cola nunca debe romperse por un fallo previo.
  auditWriteQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function insertAuditEventWithChain(
  context: Context,
  input: RecordAuditEventInput,
  userId: string
): Promise<typeof auditEvent.$inferSelect | null> {
  const chainEntry = await buildAuditChainEntry(context, input);

  const [created] = await context.db
    .insert(auditEvent)
    .values({
      actionCode: input.actionCode,
      channel: chainEntry.channel,
      encounterId: input.encounterId ?? null,
      entityId: input.entityId ?? null,
      entityType: input.entityType,
      ipHash: chainEntry.ipHash,
      occurredAt: chainEntry.occurredAt,
      patientId: input.patientId ?? null,
      reasonCode: input.reasonCode ?? null,
      resultCode: input.resultCode,
      userId,
      sequenceNumber: chainEntry.sequenceNumber,
      previousHashSha256: chainEntry.previousHashSha256,
      chainHashSha256: chainEntry.chainHashSha256,
    })
    .returning();

  return created ?? null;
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

  return await enqueueAuditWrite(async () => {
    let lastError: unknown;
    for (
      let attempt = 0;
      attempt <= AUDIT_SEQUENCE_CONFLICT_MAX_RETRIES;
      attempt++
    ) {
      try {
        return await insertAuditEventWithChain(context, input, userId);
      } catch (error) {
        lastError = error;
        if (
          attempt === AUDIT_SEQUENCE_CONFLICT_MAX_RETRIES ||
          !isAuditSequenceConflict(error)
        ) {
          throw error;
        }
      }
    }

    throw lastError;
  });
}

/** Fire-and-forget audit write; never throws to callers. */
export function recordAuditEventSafe(
  context: Context,
  input: RecordAuditEventInput
): void {
  recordAuditEvent(context, input).catch((error) => {
    console.error("[audit] failed to record audit event", {
      actionCode: input.actionCode,
      encounterId: input.encounterId ?? null,
      entityId: input.entityId ?? null,
      entityType: input.entityType,
      patientId: input.patientId ?? null,
      reasonCode: input.reasonCode ?? null,
      resultCode: input.resultCode,
      error,
    });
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

/**
 * Immutable audit chain — each event links to the previous via SHA-256 hash.
 * This creates a tamper-evident chain of custody for all audit events.
 */

const AUDIT_CHAIN_VERSION = "v1";

function serializeAuditEvent(
  event: Pick<
    typeof auditEvent.$inferSelect,
    | "userId"
    | "actionCode"
    | "entityType"
    | "entityId"
    | "patientId"
    | "encounterId"
    | "occurredAt"
    | "resultCode"
    | "reasonCode"
    | "channel"
    | "ipHash"
    | "sequenceNumber"
    | "previousHashSha256"
  >
): string {
  const parts = [
    AUDIT_CHAIN_VERSION,
    event.userId,
    event.actionCode,
    event.entityType,
    event.entityId ?? "",
    event.patientId ?? "",
    event.encounterId ?? "",
    event.occurredAt.toISOString(),
    event.resultCode,
    event.reasonCode ?? "",
    event.channel,
    event.ipHash ?? "",
    String(event.sequenceNumber),
    event.previousHashSha256 ?? "",
  ];
  return parts.join("|");
}

async function computeAuditChainHash(
  event: Parameters<typeof serializeAuditEvent>[0]
): Promise<string> {
  const data = serializeAuditEvent(event);
  const encoder = new TextEncoder();
  const hashBuffer = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(data)
  );
  const hashArray = new Uint8Array(hashBuffer);
  return Array.from(hashArray)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Retrieve the last audit chain hash for sequence continuity.
 */
export async function getLastAuditChainHash(
  context: Context
): Promise<{ chainHash: string | null; sequenceNumber: number }> {
  const [last] = await context.db
    .select({
      chainHash: auditEvent.chainHashSha256,
      seq: auditEvent.sequenceNumber,
    })
    .from(auditEvent)
    .where(isNotNull(auditEvent.chainHashSha256))
    .orderBy(desc(auditEvent.sequenceNumber))
    .limit(1);

  return {
    chainHash: last?.chainHash ?? null,
    sequenceNumber: last?.seq ?? 0,
  };
}

/**
 * Build audit insert values with chain hashes.
 */
export async function buildAuditChainEntry(
  context: Context,
  input: RecordAuditEventInput
): Promise<{
  actionCode: string;
  channel: string;
  encounterId: string | null;
  entityId: string | null;
  entityType: string;
  ipHash: string | null;
  occurredAt: Date;
  patientId: string | null;
  previousHashSha256: string | null;
  reasonCode: string | null;
  resultCode: AuditResultCode;
  sequenceNumber: number;
  chainHashSha256: string;
  userId: string;
}> {
  const userId = resolveAuditUserId(context);
  if (!userId) {
    throw new Error("Cannot build audit chain without authenticated user.");
  }

  const { chainHash: previousHash, sequenceNumber: lastSeq } =
    await getLastAuditChainHash(context);
  const sequenceNumber = lastSeq + 1;
  const occurredAt = new Date();

  const eventPayload = {
    userId,
    actionCode: input.actionCode,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    patientId: input.patientId ?? null,
    encounterId: input.encounterId ?? null,
    occurredAt,
    resultCode: input.resultCode,
    reasonCode: input.reasonCode ?? null,
    channel: resolveAuditChannel(context),
    ipHash: resolveAuditIpHash(context),
    sequenceNumber,
    previousHashSha256: previousHash,
  };

  const chainHashSha256 = await computeAuditChainHash(eventPayload);

  return {
    ...eventPayload,
    chainHashSha256,
    previousHashSha256: previousHash,
  };
}

/**
 * Query audit events for reporting with optional entity filters.
 * Filters are applied only to the report; the chain itself is global.
 */
export async function getAuditChainReport(
  context: Context,
  options: {
    entityType?: string;
    entityId?: string;
    patientId?: string;
    encounterId?: string;
    limit?: number;
  } = {}
): Promise<{ events: (typeof auditEvent.$inferSelect)[]; total: number }> {
  const filters = [
    isNotNull(auditEvent.chainHashSha256),
    options.entityType
      ? eq(auditEvent.entityType, options.entityType)
      : undefined,
    options.entityId ? eq(auditEvent.entityId, options.entityId) : undefined,
    options.patientId ? eq(auditEvent.patientId, options.patientId) : undefined,
    options.encounterId
      ? eq(auditEvent.encounterId, options.encounterId)
      : undefined,
  ].filter((f) => f !== undefined);

  const where = filters.length > 0 ? and(...filters) : undefined;
  const limit = options.limit ?? 1000;

  const events = await context.db
    .select()
    .from(auditEvent)
    .where(where)
    .orderBy(asc(auditEvent.sequenceNumber))
    .limit(limit);

  return { events, total: events.length };
}

/**
 * Verify the global audit chain for tampering.
 * The chain is global: all events with a chain hash are verified in
 * sequenceNumber order. Events without a chain hash are pre-chain
 * (historical) and are skipped.
 * Returns the first break point if any, or null if chain is intact.
 */
export async function verifyAuditChain(
  context: Context,
  options: {
    limit?: number;
  } = {}
): Promise<{
  brokenAtSequence: number | null;
  genesisSequenceNumber: number | null;
  totalChecked: number;
}> {
  const limit = options.limit ?? 1000;

  const events = await context.db
    .select()
    .from(auditEvent)
    .where(isNotNull(auditEvent.chainHashSha256))
    .orderBy(asc(auditEvent.sequenceNumber))
    .limit(limit);

  const genesisSequenceNumber = events.at(0)?.sequenceNumber ?? null;
  let previousHash: string | null = null;

  for (const event of events) {
    const expectedPrevious = event.previousHashSha256;
    if (expectedPrevious !== previousHash) {
      return {
        brokenAtSequence: event.sequenceNumber,
        genesisSequenceNumber,
        totalChecked: events.length,
      };
    }

    const recomputed = await computeAuditChainHash({
      userId: event.userId,
      actionCode: event.actionCode,
      entityType: event.entityType,
      entityId: event.entityId,
      patientId: event.patientId,
      encounterId: event.encounterId,
      occurredAt: event.occurredAt,
      resultCode: event.resultCode as AuditResultCode,
      reasonCode: event.reasonCode,
      channel: event.channel,
      ipHash: event.ipHash,
      sequenceNumber: event.sequenceNumber,
      previousHashSha256: event.previousHashSha256,
    });

    if (recomputed !== event.chainHashSha256) {
      return {
        brokenAtSequence: event.sequenceNumber,
        genesisSequenceNumber,
        totalChecked: events.length,
      };
    }

    previousHash = event.chainHashSha256;
  }

  return {
    brokenAtSequence: null,
    genesisSequenceNumber,
    totalChecked: events.length,
  };
}
