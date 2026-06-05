import type { AuthenticatedContext } from "../context";
import { o, protectedProcedure } from "../index";
import type { ActorAccessContext } from "./access-context";
import {
  type AuthorizationSuccessScope,
  recordAuthorizationSuccess,
} from "./audit";
import {
  type AccessAction,
  requireAdminPermission,
  requireEncounterAccess,
  requirePatientAccess,
  requirePermission,
  requireSiteAccess,
} from "./authorize";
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
