import { ORPCError } from "@orpc/server";

import type { AuthenticatedContext } from "../context";
import { o, protectedProcedure } from "../index";
import type { ActorAccessContext } from "./access-context";
import {
  type AuthorizationSuccessScope,
  recordAuthorizationDenied,
  recordAuthorizationSuccess,
} from "./audit";
import {
  type AccessAction,
  requireAdminPermission,
  requireAnyPermission,
  requireEncounterAccess,
  requirePatientAccess,
  requirePermission,
  requireSiteAccess,
} from "./authorize";
import { actorIsPatientPortalOnly } from "./patient-horizontal-scope";
import { isPermission, PERMISSIONS, type Permission } from "./permissions";

type GetIdFromInput = (input: unknown) => string;

function getMiddlewareInput(options: object): unknown {
  if (!("input" in options)) {
    throw new Error("Scoped middleware must be chained after .input()");
  }
  return (options as { input: unknown }).input;
}

function enrichContext<T extends AuthenticatedContext>(
  actor: ActorAccessContext,
  context: T
) {
  return {
    context: {
      ...context,
      actor,
    },
  };
}

export function accessActionFromPermission(
  permission: Permission
): AccessAction {
  if (permission === PERMISSIONS.CLINICAL_DOCUMENTS_SIGN) {
    return "sign";
  }
  if (permission.endsWith(".read")) {
    return "read";
  }
  if (permission.endsWith(".write")) {
    return "write";
  }
  return "write";
}

function permissionMiddleware(permission: Permission) {
  return o.middleware(async ({ context, next }) => {
    const authContext = context as AuthenticatedContext;
    const actor = await requirePermission(authContext, permission);
    return next(enrichContext(actor, authContext));
  });
}

/**
 * Success audit after `.input()` when the procedure is not patient/encounter scoped.
 * Chain: `.input(schema).use(auditSuccessAfterInput(permission))`
 */
export function auditSuccessAfterInput(permission: Permission) {
  if (!isPermission(permission)) {
    throw new Error(`Invalid permission: ${permission}`);
  }

  return o.middleware(async (options) => {
    const { context, next } = options;
    const authContext = context as AuthenticatedContext;
    const result = await next();
    const input = getMiddlewareInput(options);
    recordAuthorizationSuccess(authContext, permission, input);
    return result;
  });
}

/**
 * Success audit after handler when scope is known from input alone.
 * Prefer in-handler `recordAuthorizationSuccess` when scope is resolved inside the handler.
 * Chain: `.input(schema).use(auditSuccessAfterHandler(permission, getScope))`
 */
export function auditSuccessAfterHandler(
  permission: Permission,
  getScope: (input: unknown) => AuthorizationSuccessScope
) {
  if (!isPermission(permission)) {
    throw new Error(`Invalid permission: ${permission}`);
  }

  return o.middleware(async (options) => {
    const { context, next } = options;
    const authContext = context as AuthenticatedContext;
    const result = await next();
    const input = getMiddlewareInput(options);
    recordAuthorizationSuccess(authContext, permission, getScope(input));
    return result;
  });
}

/** Requires catalog permission (and PHI policy when applicable). */
export function permissionProcedure(permission: Permission) {
  if (!isPermission(permission)) {
    throw new Error(`Invalid permission: ${permission}`);
  }
  return protectedProcedure.use(permissionMiddleware(permission));
}

/**
 * Requires ANY of the given catalog permissions (union gate).
 *
 * For non-PHI master data (sedes, pagadores, roles asistenciales) no single
 * existing permission covers the legitimate reader union: the operational
 * roles read via `patients.read`, while `security_admin`/`support` (who
 * administer the master) only hold admin permissions. Creating a dedicated
 * `facilities.read` would expand the catalog; granting `patients.read` to
 * admins would leak PHI. The union keeps deny-by-default (denials audit
 * through `requireAnyPermission`) without either regression.
 */
export function anyPermissionProcedure(permissions: readonly Permission[]) {
  if (permissions.length === 0) {
    throw new Error("anyPermissionProcedure requires at least one permission");
  }
  for (const permission of permissions) {
    if (!isPermission(permission)) {
      throw new Error(`Invalid permission: ${permission}`);
    }
  }
  return protectedProcedure.use(
    o.middleware(async ({ context, next }) => {
      const authContext = context as AuthenticatedContext;
      const actor = await requireAnyPermission(authContext, permissions);
      return next(enrichContext(actor, authContext));
    })
  );
}

/** Requires `admin.users.*` catalog permission. */
export function adminProcedure(permission: Permission) {
  return protectedProcedure.use(
    o.middleware(async ({ context, next }) => {
      const authContext = context as AuthenticatedContext;
      const actor = await requireAdminPermission(authContext, permission);
      return next(enrichContext(actor, authContext));
    })
  );
}

/**
 * Niega el maestro institucional al `patient_portal`-only.
 *
 * El portal tiene `patients.read` (lee su propio expediente vía endpoints
 * titular dedicados), así que pasaría la unión `patients.read` +
 * `admin.users.read` de las lecturas del maestro. El maestro (sedes,
 * pagadores, roles asistenciales con documentos) no es su expediente: se
 * deniega aquí con FORBIDDEN genérico. Encadenar DESPUÉS de
 * `anyPermissionProcedure` (que ya resolvió el actor en contexto).
 */
export function denyPatientPortalOnly() {
  return o.middleware(({ context, next }) => {
    const authContext = context as AuthenticatedContext;
    if (authContext.actor && actorIsPatientPortalOnly(authContext.actor)) {
      recordAuthorizationDenied(authContext, PERMISSIONS.PATIENTS_READ, {
        entityType: "master",
        reasonCode: "patient_portal_master_denied",
      });
      throw new ORPCError("FORBIDDEN", { message: "Access denied." });
    }
    return next();
  });
}

/**
 * Patient scope middleware — chain **after** `.input()`:
 * `.input(schema).use(patientScopedProcedure(permission, getPatientId))`
 */
export function patientScopedProcedure(
  permission: Permission,
  getPatientId: GetIdFromInput
) {
  if (!isPermission(permission)) {
    throw new Error(`Invalid permission: ${permission}`);
  }

  const action = accessActionFromPermission(permission);

  return o.middleware(async (options) => {
    const { context, next } = options;
    const input = getMiddlewareInput(options);
    const authContext = context as AuthenticatedContext;
    const patientId = getPatientId(input);
    const actor = await requirePermission(authContext, permission);
    await requirePatientAccess(authContext, patientId, action);
    const result = await next(enrichContext(actor, authContext));
    recordAuthorizationSuccess(authContext, permission, input);
    return result;
  });
}

/**
 * Encounter scope middleware — chain **after** `.input()`:
 * `.input(schema).use(encounterScopedProcedure(permission, getEncounterId))`
 */
export function encounterScopedProcedure(
  permission: Permission,
  getEncounterId: GetIdFromInput
) {
  if (!isPermission(permission)) {
    throw new Error(`Invalid permission: ${permission}`);
  }

  const action = accessActionFromPermission(permission);

  return o.middleware(async (options) => {
    const { context, next } = options;
    const input = getMiddlewareInput(options);
    const authContext = context as AuthenticatedContext;
    const encounterId = getEncounterId(input);
    const actor = await requirePermission(authContext, permission);
    await requireEncounterAccess(authContext, encounterId, action);
    const result = await next(enrichContext(actor, authContext));
    recordAuthorizationSuccess(authContext, permission, input);
    return result;
  });
}

/**
 * Site scope middleware — chain **after** `.input()`:
 * `.input(schema).use(siteScopedProcedure(permission, getSiteId))`
 */
export function siteScopedProcedure(
  permission: Permission,
  getSiteId: GetIdFromInput
) {
  if (!isPermission(permission)) {
    throw new Error(`Invalid permission: ${permission}`);
  }

  return o.middleware(async (options) => {
    const { context, next } = options;
    const input = getMiddlewareInput(options);
    const authContext = context as AuthenticatedContext;
    await requirePermission(authContext, permission);
    const actor = await requireSiteAccess(
      authContext,
      getSiteId(input),
      permission
    );
    const result = await next(enrichContext(actor, authContext));
    recordAuthorizationSuccess(authContext, permission, input);
    return result;
  });
}
