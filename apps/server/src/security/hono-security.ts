import { ORPCError } from "@orpc/server";
import {
  type AuthenticatedContext,
  type Context,
  createContext,
} from "@wellfit-emr/api/context";
import type { AccessChannel } from "@wellfit-emr/api/security/access-context";
import {
  type ActorAccessContext,
  getActorAccessContext,
  resolveClientIpFromHeaders,
} from "@wellfit-emr/api/security/access-context";
import {
  type AuthorizationSuccessScope,
  type RecordAuditEventInput,
  recordAuditEventSafe,
  recordAuthorizationDenied,
  recordAuthorizationSuccess,
  withAudit,
} from "@wellfit-emr/api/security/audit";
import {
  type AccessAction,
  enforceAnyPermission,
  enforcePermission,
  requireActor,
  requirePatientAccess,
  requirePermission,
} from "@wellfit-emr/api/security/authorize";
import {
  isPermission,
  PERMISSIONS,
  type Permission,
} from "@wellfit-emr/api/security/permissions";
import { patient, patientDocument } from "@wellfit-emr/db/schema/clinical";
import { env } from "@wellfit-emr/env/server";
import { eq } from "drizzle-orm";
import type { Context as HonoContext } from "hono";
import { getConnInfo } from "hono/bun";

const ACCESS_DENIED_BODY = { error: "Access denied." } as const;
const PATIENT_DOCUMENT_NOT_FOUND_MESSAGE = "Document not found.";

export function createHonoSecurityContext(
  c: HonoContext,
  accessChannel: AccessChannel
): Promise<Context> {
  return createContext({
    context: c,
    accessChannel,
    clientIp: resolveClientIpForHono(c),
  });
}

/** When TRUST_PROXY is false, only the connection address is trusted (not client headers). */
export function resolveClientIpForHono(c: HonoContext): string | undefined {
  const trustProxy = env.TRUST_PROXY;
  const fromHeaders = resolveClientIpFromHeaders(c.req.raw.headers, {
    trustProxy,
  });
  if (fromHeaders) {
    return fromHeaders;
  }

  if (trustProxy) {
    return;
  }

  try {
    const address = getConnInfo(c).remote.address;
    return typeof address === "string" && address.length > 0
      ? address
      : undefined;
  } catch {
    return;
  }
}

export function isHonoResponse<T>(value: T | Response): value is Response {
  return value instanceof Response;
}

export function honoUnauthorized(c: HonoContext): Response {
  return c.json({ error: "Unauthorized" }, 401);
}

export function honoForbidden(c: HonoContext): Response {
  return c.json(ACCESS_DENIED_BODY, 403);
}

export function honoNotFound(c: HonoContext, message = "Not found."): Response {
  return c.json({ error: message }, 404);
}

export function honoBadRequest(c: HonoContext, message: string): Response {
  return c.json({ error: message }, 400);
}

export function mapAuthorizeErrorToResponse(
  c: HonoContext,
  error: unknown
): Response | null {
  if (!(error instanceof ORPCError)) {
    return null;
  }

  switch (error.code) {
    case "UNAUTHORIZED":
      return honoUnauthorized(c);
    case "FORBIDDEN":
      return honoForbidden(c);
    case "NOT_FOUND":
      return honoNotFound(c, error.message || "Not found.");
    case "BAD_REQUEST":
      return honoBadRequest(c, error.message || "Bad request.");
    default:
      return null;
  }
}

export async function runHonoAuthorize<T>(
  c: HonoContext,
  fn: () => Promise<T>
): Promise<T | Response> {
  try {
    return await fn();
  } catch (error) {
    const response = mapAuthorizeErrorToResponse(c, error);
    if (response) {
      return response;
    }
    throw error;
  }
}

export async function requireHonoAuthenticatedContext(
  c: HonoContext,
  accessChannel: AccessChannel
): Promise<(AuthenticatedContext & { actor: ActorAccessContext }) | Response> {
  const context = await createHonoSecurityContext(c, accessChannel);
  if (!context.session?.user) {
    return honoUnauthorized(c);
  }

  const actor = await getActorAccessContext(context);
  if (!actor) {
    return honoUnauthorized(c);
  }

  return {
    ...context,
    session: context.session,
    actor,
  };
}

export async function requireHonoPermission(
  c: HonoContext,
  context: AuthenticatedContext,
  permission: Permission
): Promise<ActorAccessContext | Response> {
  return await runHonoAuthorize(c, () =>
    requirePermission(context, permission)
  );
}

export async function requireHonoPatientAccess(
  c: HonoContext,
  context: AuthenticatedContext,
  patientId: string,
  action: AccessAction
): Promise<ActorAccessContext | Response> {
  return await runHonoAuthorize(c, () =>
    requirePatientAccess(context, patientId, action)
  );
}

export async function requireHonoChatAccess(
  c: HonoContext,
  context: AuthenticatedContext,
  selectedPatientId: string
): Promise<{ actor: ActorAccessContext; permission: Permission } | Response> {
  const actorResult = await requireHonoPatientAccess(
    c,
    context,
    selectedPatientId,
    "read"
  );
  if (isHonoResponse(actorResult)) {
    return actorResult;
  }
  return { actor: actorResult, permission: PERMISSIONS.PATIENTS_READ };
}

export type AuthorizedPatientDocument = typeof patientDocument.$inferSelect;

/**
 * Authorize download before revealing whether the document exists.
 * Missing documents and denied access both return 404 to limit ID enumeration.
 */
export async function requireHonoPatientDocumentDownload(
  c: HonoContext,
  context: AuthenticatedContext,
  documentId: string
): Promise<
  | {
      actor: ActorAccessContext;
      permission: Permission;
      document: AuthorizedPatientDocument;
    }
  | Response
> {
  return await runHonoAuthorize(c, async () => {
    const actor = await requireActor(context);

    const [doc] = await context.db
      .select()
      .from(patientDocument)
      .where(eq(patientDocument.id, documentId))
      .limit(1);

    if (!doc) {
      throw new ORPCError("NOT_FOUND", {
        message: PATIENT_DOCUMENT_NOT_FOUND_MESSAGE,
      });
    }

    const scope = {
      entityId: documentId,
      entityType: "patient_document",
      patientId: doc.patientId,
    };

    let permission: Permission;
    try {
      permission = enforceAnyPermission(context, actor, [
        PERMISSIONS.ATTACHMENTS_DOWNLOAD,
        PERMISSIONS.PATIENTS_READ,
      ]);
      enforcePermission(context, actor, permission, scope);

      const [patientRow] = await context.db
        .select({ id: patient.id })
        .from(patient)
        .where(eq(patient.id, doc.patientId))
        .limit(1);

      if (!patientRow) {
        throw new ORPCError("NOT_FOUND", {
          message: PATIENT_DOCUMENT_NOT_FOUND_MESSAGE,
        });
      }

      await requirePatientAccess(context, doc.patientId, "read");
    } catch (error) {
      if (
        error instanceof ORPCError &&
        (error.code === "FORBIDDEN" || error.code === "NOT_FOUND")
      ) {
        throw new ORPCError("NOT_FOUND", {
          message: PATIENT_DOCUMENT_NOT_FOUND_MESSAGE,
        });
      }
      throw error;
    }

    return {
      actor,
      permission,
      document: doc,
    };
  });
}

export function recordHonoAuthorizationDenied(
  context: Context,
  permission: string,
  scope?: Partial<RecordAuditEventInput>
): void {
  recordAuthorizationDenied(context, permission, scope);
}

export function recordHonoAuthorizationSuccess(
  context: AuthenticatedContext,
  permission: Permission,
  scope?: AuthorizationSuccessScope
): void {
  recordAuthorizationSuccess(context, permission, scope);
}

export function recordHonoAudit(
  context: AuthenticatedContext,
  input: RecordAuditEventInput
): void {
  recordAuditEventSafe(context, input);
}

export async function withHonoAudit<T>(
  context: AuthenticatedContext,
  input: Omit<RecordAuditEventInput, "resultCode">,
  fn: () => Promise<T>
): Promise<T> {
  return await withAudit(context, { ...input, resultCode: "success" }, fn);
}

export function recordHonoSessionDenied(
  context: Context,
  permission: string
): void {
  if (!isPermission(permission)) {
    return;
  }
  recordAuditEventSafe(context, {
    actionCode: permission,
    entityType: "session",
    resultCode: "denied",
    reasonCode: "unauthenticated",
  });
}
