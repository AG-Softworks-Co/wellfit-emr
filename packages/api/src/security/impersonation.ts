import { ORPCError } from "@orpc/server";

import type { AuthenticatedContext } from "../context";
import { parseImpersonationFromSession } from "./access-context";
import { recordAuditEventSafe } from "./audit";

/** Distinct audit action codes for impersonation lifecycle (not RBAC permission codes). */
export const IMPERSONATION_AUDIT_ACTIONS = {
  START: "support.impersonate.start",
  END: "support.impersonate.end",
} as const;

const ACCESS_DENIED_MESSAGE = "Access denied.";

export interface ActiveImpersonationSession {
  impersonatedUserId: string;
  supportUserId: string;
}

/**
 * Allows ending impersonation without `support.impersonate` on the impersonated user.
 * Requires an active Better Auth impersonation session (`session.impersonatedBy`).
 */
export function requireActiveImpersonationSession(
  context: AuthenticatedContext
): ActiveImpersonationSession {
  const impersonation = parseImpersonationFromSession(context.session);
  if (!(impersonation.isImpersonating && impersonation.impersonatedByUserId)) {
    throw new ORPCError("FORBIDDEN", {
      message: ACCESS_DENIED_MESSAGE,
    });
  }

  return {
    impersonatedUserId: context.session.user.id,
    supportUserId: impersonation.impersonatedByUserId,
  };
}

export function recordImpersonationStart(
  context: AuthenticatedContext,
  targetUserId: string
): void {
  recordAuditEventSafe(context, {
    actionCode: IMPERSONATION_AUDIT_ACTIONS.START,
    entityType: "user",
    entityId: targetUserId,
    resultCode: "success",
  });
}

export function recordImpersonationEnd(
  context: AuthenticatedContext,
  input: ActiveImpersonationSession
): void {
  recordAuditEventSafe(context, {
    actionCode: IMPERSONATION_AUDIT_ACTIONS.END,
    entityType: "user",
    entityId: input.impersonatedUserId,
    reasonCode: `support_user:${input.supportUserId}`,
    resultCode: "success",
  });
}
