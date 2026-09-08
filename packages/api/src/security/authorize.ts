import { encounter, patient, site } from "@ibt-his-platform/db/schema/clinical";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";

import type { Context } from "../context";
import {
  type ActorAccessContext,
  actorHasPermission,
  getActorAccessContext,
} from "./access-context";
import { recordAuthorizationDenied } from "./audit";
import {
  actorIsPatientPortalOnly,
  loadPatientCareSiteLinks,
  type PatientListScopeFilter,
  patientMatchesActorHorizontalScope,
  resolvePatientListScopeFilter,
} from "./patient-horizontal-scope";
import {
  getPermissionsForRole,
  isClinicalRole,
  isPermission,
  PERMISSIONS,
  type Permission,
} from "./permissions";

export type AccessAction = "read" | "write" | "sign";

export type AuthorizeResource = "patients" | "encounters";

/**
 * Permissions whose read path exposes PHI; requires at least one active clinical role.
 *
 * `ihce.read` and `audit.read` are intentionally excluded: they gate regulatory or
 * operational metadata, not the same PHI surfaces as patient/encounter/clinical-record reads.
 */
export const PHI_READ_PERMISSIONS: ReadonlySet<Permission> = new Set([
  PERMISSIONS.PATIENTS_READ,
  PERMISSIONS.ENCOUNTERS_READ,
  PERMISSIONS.CLINICAL_RECORDS_READ,
  PERMISSIONS.CLINICAL_DOCUMENTS_READ,
  PERMISSIONS.ATTACHMENTS_READ,
  PERMISSIONS.ATTACHMENTS_DOWNLOAD,
]);

/** Client-safe message for permission / site / PHI policy denial (no permission codes). */
const ACCESS_DENIED_MESSAGE = "Access denied.";

function throwAccessDenied(
  context: Context,
  permission: string,
  scope?: {
    entityId?: string | null;
    entityType?: string;
    encounterId?: string | null;
    patientId?: string | null;
    reasonCode?: string;
  }
): never {
  recordAuthorizationDenied(context, permission, scope);
  throw new ORPCError("FORBIDDEN", {
    message: ACCESS_DENIED_MESSAGE,
  });
}

/**
 * Missing clinical resources use NOT_FOUND (fail closed, limits ID enumeration).
 * Permission and site denials use generic FORBIDDEN messages above.
 */

const ADMIN_PERMISSIONS: ReadonlySet<Permission> = new Set([
  PERMISSIONS.ADMIN_USERS_READ,
  PERMISSIONS.ADMIN_USERS_MANAGE,
]);

export function isPhiReadPermission(permission: string): boolean {
  return isPermission(permission) && PHI_READ_PERMISSIONS.has(permission);
}

export function isAdminPermission(
  permission: string
): permission is Permission {
  return isPermission(permission) && ADMIN_PERMISSIONS.has(permission);
}

export function permissionForResourceAction(
  resource: AuthorizeResource,
  action: AccessAction
): Permission {
  if (action === "sign") {
    return PERMISSIONS.CLINICAL_DOCUMENTS_SIGN;
  }

  const code = `${resource}.${action}`;
  if (!isPermission(code)) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: `Invalid permission mapping for ${resource}.${action}`,
    });
  }
  return code;
}

/** Patient-level permission required before encounter-scoped checks (`sign` uses `patients.read`). */
export function patientChainPermissionForAction(
  action: AccessAction
): Permission {
  if (action === "sign") {
    return PERMISSIONS.PATIENTS_READ;
  }
  return permissionForResourceAction("patients", action);
}

export function actorCanAccessSite(
  actor: ActorAccessContext,
  siteId: string,
  siteOrganizationId?: string
): boolean {
  if (actor.siteScope.kind === "organization-wide") {
    return (
      actor.organizationId !== null &&
      siteOrganizationId === actor.organizationId
    );
  }
  return actor.siteScope.siteIds.includes(siteId);
}

export function enforcePhiReadPolicy(
  context: Context,
  actor: ActorAccessContext,
  permission: string
): void {
  if (isPhiReadPermission(permission) && actor.clinicalRoleCodes.length === 0) {
    throwAccessDenied(context, permission, { reasonCode: "phi_policy" });
  }
}

export function enforcePermission(
  context: Context,
  actor: ActorAccessContext,
  permission: string,
  scope?: {
    entityId?: string | null;
    entityType?: string;
    encounterId?: string | null;
    patientId?: string | null;
    reasonCode?: string;
  }
): void {
  if (!isPermission(permission)) {
    throwAccessDenied(context, permission, {
      ...scope,
      reasonCode: scope?.reasonCode ?? "invalid_permission",
    });
  }

  enforcePhiReadPolicy(context, actor, permission);

  if (!actorHasPermission(actor, permission)) {
    throwAccessDenied(context, permission, {
      ...scope,
      reasonCode: scope?.reasonCode ?? "missing_permission",
    });
  }
}

export function enforceAnyPermission(
  context: Context,
  actor: ActorAccessContext,
  permissions: readonly string[]
): Permission {
  const catalogPermissions = permissions.filter(isPermission);
  if (catalogPermissions.length === 0) {
    throwAccessDenied(context, permissions[0] ?? "unknown", {
      reasonCode: "missing_permission",
    });
  }

  const granted = catalogPermissions.find((permission) =>
    actorHasPermission(actor, permission)
  );

  if (!granted) {
    throwAccessDenied(
      context,
      catalogPermissions[0] ?? permissions[0] ?? "unknown",
      {
        reasonCode: "missing_permission",
      }
    );
  }

  enforcePhiReadPolicy(context, actor, granted);
  return granted;
}

export function enforceSiteAccess(
  context: Context,
  actor: ActorAccessContext,
  siteId: string,
  permission: string,
  siteOrganizationId?: string
): void {
  if (!actorCanAccessSite(actor, siteId, siteOrganizationId)) {
    throwAccessDenied(context, permission, { reasonCode: "site_scope" });
  }
}

async function loadSiteOrganizationId(
  context: Context,
  siteId: string
): Promise<string> {
  const [row] = await context.db
    .select({ organizationId: site.organizationId })
    .from(site)
    .where(eq(site.id, siteId))
    .limit(1);

  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "Site not found." });
  }

  return row.organizationId;
}

export async function requireActor(
  context: Context
): Promise<ActorAccessContext> {
  if (context.actor) {
    return context.actor;
  }
  const actor = await getActorAccessContext(context);
  if (!actor) {
    throw new ORPCError("UNAUTHORIZED");
  }
  return actor;
}

export async function requirePermission(
  context: Context,
  permission: Permission | string
): Promise<ActorAccessContext> {
  const actor = await requireActor(context);
  enforcePermission(context, actor, permission);
  return actor;
}

export async function requireAnyPermission(
  context: Context,
  permissions: readonly string[]
): Promise<ActorAccessContext> {
  const actor = await requireActor(context);
  enforceAnyPermission(context, actor, permissions);
  return actor;
}

export async function requireSiteAccess(
  context: Context,
  siteId: string,
  permission: string = PERMISSIONS.ENCOUNTERS_READ
): Promise<ActorAccessContext> {
  const actor = await requireActor(context);
  const siteOrganizationId = await loadSiteOrganizationId(context, siteId);
  enforceSiteAccess(context, actor, siteId, permission, siteOrganizationId);
  return actor;
}

export function requireAdminPermission(
  context: Context,
  permission: Permission
): Promise<ActorAccessContext> {
  if (!isAdminPermission(permission)) {
    throwAccessDenied(context, permission, {
      reasonCode: "invalid_permission",
    });
  }
  return requirePermission(context, permission);
}

/**
 * Cierra la puerta a las cuentas de portal.
 *
 * `requirePatientAccess` ya lo hacia por su cuenta —consulta el alcance
 * horizontal, que devuelve `false` para el portal— pero era **la unica** ruta
 * que lo hacia. Listar pacientes y abrir una atencion pasaban por el alcance por
 * sede, y como el usuario de portal esta ligado a una sede, los dos le
 * respondian con datos: los diez pacientes de la sede y la atencion completa de
 * cualquiera de ellos.
 *
 * La regla vive ahora en un sitio y se aplica en los tres. Deja acta como
 * cualquier otra denegacion, para que un intento quede registrado y no solo
 * rechazado.
 */
function assertNotPatientPortalOnly(
  context: Context,
  actor: ActorAccessContext,
  permission: Permission
): void {
  if (!actorIsPatientPortalOnly(actor)) {
    return;
  }
  throwAccessDenied(context, permission, {
    reasonCode: "patient_portal_no_titular_binding",
  });
}

export async function requirePatientAccess(
  context: Context,
  patientId: string,
  action: AccessAction,
  _purposeCode?: string
): Promise<ActorAccessContext> {
  const actor = await requireActor(context);

  const [row] = await context.db
    .select({ id: patient.id })
    .from(patient)
    .where(eq(patient.id, patientId))
    .limit(1);

  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "Patient not found." });
  }

  const patientPermission = patientChainPermissionForAction(action);
  const patientScope = {
    entityId: patientId,
    entityType: "patient",
    patientId,
  };
  enforcePermission(context, actor, patientPermission, patientScope);

  if (action === "sign") {
    enforcePermission(context, actor, PERMISSIONS.CLINICAL_DOCUMENTS_SIGN, {
      ...patientScope,
      entityType: "clinical_document",
    });
  }

  const careLinks = await loadPatientCareSiteLinks(context, patientId);
  if (!patientMatchesActorHorizontalScope(actor, careLinks)) {
    throwAccessDenied(context, patientPermission, {
      ...patientScope,
      reasonCode: "site_scope",
    });
  }

  return actor;
}

/**
 * Resolves horizontal scope for `patients.list` (no global listing).
 * Site-bound actors without `siteId` use assigned sites; org-wide actors filter by `organizationId`.
 */
export async function requirePatientListScope(
  context: Context,
  input: { siteId?: string }
): Promise<PatientListScopeFilter> {
  const actor = await requireActor(context);
  const patientPermission = PERMISSIONS.PATIENTS_READ;
  enforcePermission(context, actor, patientPermission);
  assertNotPatientPortalOnly(context, actor, patientPermission);

  const filter = resolvePatientListScopeFilter(actor, input.siteId);

  if (input.siteId) {
    await requireSiteAccess(context, input.siteId, patientPermission);
    return filter;
  }

  if (actor.siteScope.kind === "organization-wide") {
    if (!filter.organizationId) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Provide siteId.",
      });
    }
    return filter;
  }

  if (!filter.siteIds || filter.siteIds.length === 0) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Provide siteId.",
    });
  }

  return filter;
}

/** Requires `patientId` or `encounterId` before unscoped PHI list queries. */
export async function requirePatientOrEncounterListScope(
  context: Context,
  input: { patientId?: string; encounterId?: string },
  action: AccessAction = "read"
): Promise<void> {
  if (!(input.patientId || input.encounterId)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Provide patientId or encounterId.",
    });
  }

  if (input.encounterId) {
    await requireEncounterAccess(context, input.encounterId, action);
  } else if (input.patientId) {
    await requirePatientAccess(context, input.patientId, action);
  }
}

/** Requires `siteId` or `patientId` before unscoped encounter list queries. */
export async function requireSiteOrPatientListScope(
  context: Context,
  input: { patientId?: string; siteId?: string },
  action: AccessAction = "read"
): Promise<void> {
  if (!(input.siteId || input.patientId)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Provide siteId or patientId.",
    });
  }

  if (input.siteId) {
    await requireSiteAccess(context, input.siteId);
  }
  if (input.patientId) {
    await requirePatientAccess(context, input.patientId, action);
  }
}

export async function requireEncounterListScope(
  context: Context,
  encounterId: string | undefined,
  action: AccessAction = "read"
): Promise<void> {
  if (!encounterId) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Provide encounterId.",
    });
  }

  await requireEncounterAccess(context, encounterId, action);
}

/** Requires `entityId` and `entityType` before unscoped retention list queries. */
export function requireEntityListScope(input: {
  entityId?: string;
  entityType?: string;
}): void {
  if (!(input.entityId && input.entityType)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Provide entityId and entityType.",
    });
  }
}

export async function requireEncounterAccess(
  context: Context,
  encounterId: string,
  action: AccessAction
): Promise<ActorAccessContext> {
  const actor = await requireActor(context);
  assertNotPatientPortalOnly(context, actor, PERMISSIONS.ENCOUNTERS_READ);

  const [row] = await context.db
    .select({
      patientId: encounter.patientId,
      siteId: encounter.siteId,
      siteOrganizationId: site.organizationId,
    })
    .from(encounter)
    .innerJoin(site, eq(encounter.siteId, site.id))
    .where(eq(encounter.id, encounterId))
    .limit(1);

  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "Encounter not found." });
  }

  const patientPermission = patientChainPermissionForAction(action);
  const encounterScope = {
    entityId: encounterId,
    entityType: "encounter",
    encounterId,
    patientId: row.patientId,
  };
  enforcePermission(context, actor, patientPermission, encounterScope);

  if (action === "sign") {
    // Same sign gate as patient-scoped document flows; encounter write/read not required.
    enforcePermission(context, actor, PERMISSIONS.CLINICAL_DOCUMENTS_SIGN, {
      ...encounterScope,
      entityType: "clinical_document",
    });
  } else {
    enforcePermission(
      context,
      actor,
      permissionForResourceAction("encounters", action),
      encounterScope
    );
  }

  enforceSiteAccess(
    context,
    actor,
    row.siteId,
    patientPermission,
    row.siteOrganizationId
  );

  return actor;
}

/** Builds an actor from the static role matrix (unit tests). */
export function actorFromRoleMatrix(
  roleCode: string,
  options?: {
    siteId?: string | null;
    userId?: string;
  }
): ActorAccessContext {
  const permissions = isClinicalRole(roleCode)
    ? getPermissionsForRole(roleCode)
    : [];

  const siteId = options?.siteId === undefined ? null : options.siteId;

  return {
    accessChannel: "orpc",
    clinicalRoleCodes: [roleCode],
    hashedIp: null,
    impersonatedByUserId: null,
    isImpersonating: false,
    organizationId: null,
    permissions: new Set(permissions),
    practitionerId: null,
    siteScope:
      siteId === null
        ? { kind: "organization-wide" }
        : { kind: "sites", siteIds: siteId ? [siteId] : [] },
    userAgent: null,
    userId: options?.userId ?? "test-user",
  };
}
