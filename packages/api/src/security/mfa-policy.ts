import { ORPCError } from "@orpc/server";

import type { Context } from "../context";
import { getActorAccessContext } from "./access-context";
import { recordAuthorizationDenied } from "./audit";
import { CLINICAL_ROLES, PERMISSIONS } from "./permissions";

/** Client-safe message for MFA policy denial (no internal codes). */
const ACCESS_DENIED_MESSAGE = "Access denied.";

/** Better Auth `user.role` value with elevated platform access. */
const BETTER_AUTH_ADMIN_ROLE = "admin";

/** Clinical roles that must enable 2FA before privileged exports or impersonation. */
const MFA_REQUIRED_CLINICAL_ROLES = new Set<string>([
  CLINICAL_ROLES.SECURITY_ADMIN,
  CLINICAL_ROLES.AUDITOR,
  CLINICAL_ROLES.SUPPORT,
]);

/**
 * Acciones que exigen segundo factor a cualquiera que tenga el permiso.
 *
 * Aqui estaba `rips.export`, y se fue con el modulo. **No se sustituye por
 * `ihce.export`**: ese lo tiene el medico tratante, y exigirle 2FA para
 * entregarle a un paciente su propia historia convertiria un derecho del
 * paciente en un tramite. `ihce.export` sigue siendo *condicional* —lo pide
 * cuando lo ejerce un rol de los que deben tener 2FA— y eso se resuelve mas
 * abajo, por rol.
 */
export const PRIVILEGED_PERMISSIONS_REQUIRING_MFA = [
  PERMISSIONS.SUPPORT_IMPERSONATE,
] as const;

export type PrivilegedPermissionRequiringMfa =
  (typeof PRIVILEGED_PERMISSIONS_REQUIRING_MFA)[number];

/** oRPC permissions that may invoke `requireMfaForPrivilegedAction`. */
export const MFA_GATED_PERMISSIONS = [
  ...PRIVILEGED_PERMISSIONS_REQUIRING_MFA,
  PERMISSIONS.IHCE_EXPORT,
] as const;

export type MfaGatedPermission = (typeof MFA_GATED_PERMISSIONS)[number];

const PRIVILEGED_PERMISSIONS_REQUIRING_MFA_SET = new Set<string>(
  PRIVILEGED_PERMISSIONS_REQUIRING_MFA
);

export function isMfaGatedPermission(
  permission: string
): permission is MfaGatedPermission {
  return (MFA_GATED_PERMISSIONS as readonly string[]).includes(permission);
}

export function isPrivilegedPermissionRequiringMfa(
  permission: string
): permission is PrivilegedPermissionRequiringMfa {
  return PRIVILEGED_PERMISSIONS_REQUIRING_MFA_SET.has(permission);
}

/** Session user fields from Better Auth (includes `twoFactor` plugin). */
export interface SessionUserWithMfa {
  role?: string | null;
  twoFactorEnabled?: boolean | null;
}

export function isBetterAuthAdminUser(user: SessionUserWithMfa): boolean {
  return user.role === BETTER_AUTH_ADMIN_ROLE;
}

export function isMfaRequiredClinicalRole(roleCode: string): boolean {
  return MFA_REQUIRED_CLINICAL_ROLES.has(roleCode);
}

export function hasTwoFactorEnabled(user: SessionUserWithMfa): boolean {
  return user.twoFactorEnabled === true;
}

/**
 * True when the current session user is a Better Auth admin or holds an active
 * clinical role that requires MFA (`security_admin`, `auditor`, `support`).
 */
export async function userRequiresMfa(context: Context): Promise<boolean> {
  const sessionUser = context.session?.user;
  if (!sessionUser) {
    return false;
  }

  if (isBetterAuthAdminUser(sessionUser)) {
    return true;
  }

  const actor = context.actor ?? (await getActorAccessContext(context));
  if (!actor) {
    return false;
  }

  return actor.clinicalRoleCodes.some((code) =>
    isMfaRequiredClinicalRole(code)
  );
}

/**
 * Whether the given privileged action requires 2FA for the current session.
 * - `rips.export` / `support.impersonate`: always (permission gate).
 * - `ihce.export`: only for Better Auth admin or MFA-required clinical roles;
 *   physicians may export IHCE bundles without 2FA for clinical workflow.
 */
export async function privilegedActionRequiresMfa(
  context: Context,
  permission: MfaGatedPermission
): Promise<boolean> {
  if (isPrivilegedPermissionRequiringMfa(permission)) {
    return true;
  }

  return await userRequiresMfa(context);
}

export interface RequireMfaForPrivilegedActionOptions {
  permission: MfaGatedPermission;
}

/**
 * Enforces MFA for privileged actions. Denies with generic `FORBIDDEN` when MFA
 * is required and `session.user.twoFactorEnabled` is not true.
 */
export async function requireMfaForPrivilegedAction(
  context: Context,
  options: RequireMfaForPrivilegedActionOptions
): Promise<void> {
  const { permission } = options;

  if (!context.session?.user) {
    throw new ORPCError("UNAUTHORIZED", { message: "Unauthorized" });
  }

  const requiresMfa = await privilegedActionRequiresMfa(context, permission);
  if (!requiresMfa) {
    return;
  }

  if (!hasTwoFactorEnabled(context.session.user)) {
    recordAuthorizationDenied(context, permission, {
      reasonCode: "mfa_required",
    });
    throw new ORPCError("FORBIDDEN", {
      message: ACCESS_DENIED_MESSAGE,
    });
  }
}
