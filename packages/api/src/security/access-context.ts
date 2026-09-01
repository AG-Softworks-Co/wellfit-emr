import { createHash } from "node:crypto";

import {
  clinicalRole,
  permission,
  practitionerRole,
  rolePermission,
  site,
  userClinicalRole,
  userPractitionerLink,
} from "@ibt-his-platform/db/schema/clinical";
import { and, desc, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";

import type { Context } from "../context";
import { isPermission } from "./permissions";

/** Channel that originated the request (for audit and policy hooks). */
export type AccessChannel =
  | "orpc"
  | "hono"
  | "ai-chat"
  | "openapi"
  | "upload"
  | "download"
  | "pdf-autofill";

/**
 * Resolved site access from active `user_clinical_role` rows.
 *
 * - `{ kind: "organization-wide" }` — at least one active assignment has `site_id` null
 *   (all sites in the user's organization once enforcement is active).
 * - `{ kind: "sites", siteIds: [] }` — no active assignments, or only site-bound rows with
 *   no resolved ids (not org-wide).
 */
export type SiteAccessScope =
  | { kind: "organization-wide" }
  | { kind: "sites"; siteIds: readonly string[] };

export interface RolePermissionGrant {
  code: string;
  roleId: string;
}

export interface ActorAccessContext {
  accessChannel: AccessChannel;
  clinicalRoleCodes: readonly string[];
  hashedIp: string | null;
  impersonatedByUserId: string | null;
  isImpersonating: boolean;
  organizationId: string | null;
  permissions: ReadonlySet<string>;
  practitionerId: string | null;
  siteScope: SiteAccessScope;
  userAgent: string | null;
  userId: string;
}

export interface ClinicalRoleAssignmentSnapshot {
  effectiveFrom: Date;
  effectiveTo: Date | null;
  roleCode: string;
  roleId: string;
  siteId: string | null;
}

const ACCESS_CONTEXT_PROMISE = Symbol("accessContextPromise");

type ContextWithAccessCache = Context & {
  [ACCESS_CONTEXT_PROMISE]?: Promise<ActorAccessContext | null>;
};

export function isAssignmentActiveAt(
  at: Date,
  effectiveFrom: Date,
  effectiveTo: Date | null
): boolean {
  if (effectiveFrom.getTime() > at.getTime()) {
    return false;
  }
  if (effectiveTo === null) {
    return true;
  }
  return effectiveTo.getTime() > at.getTime();
}

/**
 * `user_clinical_role.site_id` null means organization-wide site access (all sites
 * in the user's organization once enforcement is active), not "no site access".
 */
export function resolveSiteAccessScope(
  assignments: readonly Pick<ClinicalRoleAssignmentSnapshot, "siteId">[]
): SiteAccessScope {
  if (assignments.some((assignment) => assignment.siteId === null)) {
    return { kind: "organization-wide" };
  }

  const siteIds = [
    ...new Set(
      assignments
        .map((assignment) => assignment.siteId)
        .filter((siteId): siteId is string => siteId !== null)
    ),
  ].sort((a, b) => a.localeCompare(b));

  return { kind: "sites", siteIds };
}

export function unionPermissionCodes(
  codes: Iterable<string>
): ReadonlySet<string> {
  const granted = new Set<string>();
  for (const code of codes) {
    if (isPermission(code)) {
      granted.add(code);
    }
  }
  return granted;
}

export function hashIpAddress(ip: string | null | undefined): string | null {
  const normalized = ip?.trim();
  if (!normalized) {
    return null;
  }
  return createHash("sha256").update(normalized).digest("hex");
}

export function parseImpersonationFromSession(session: Context["session"]): {
  isImpersonating: boolean;
  impersonatedByUserId: string | null;
} {
  const impersonatedBy = readSessionImpersonatedBy(session);
  if (!impersonatedBy) {
    return { isImpersonating: false, impersonatedByUserId: null };
  }
  return {
    isImpersonating: true,
    impersonatedByUserId: impersonatedBy,
  };
}

function readSessionImpersonatedBy(session: Context["session"]): string | null {
  if (!session || typeof session !== "object") {
    return null;
  }
  const sessionRecord = (
    session as { session?: { impersonatedBy?: string | null } }
  ).session;
  const impersonatedBy = sessionRecord?.impersonatedBy;
  return typeof impersonatedBy === "string" && impersonatedBy.length > 0
    ? impersonatedBy
    : null;
}

function readSessionIpAddress(session: Context["session"]): string | null {
  if (!session || typeof session !== "object") {
    return null;
  }
  const sessionRecord = (session as { session?: { ipAddress?: string | null } })
    .session;
  const ipAddress = sessionRecord?.ipAddress;
  return typeof ipAddress === "string" && ipAddress.length > 0
    ? ipAddress
    : null;
}

export function resolveClientIpFromHeaders(
  headers: Headers,
  options?: { trustProxy?: boolean }
): string | null {
  if (!options?.trustProxy) {
    return null;
  }

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) {
      return first;
    }
  }

  for (const headerName of [
    "x-real-ip",
    "cf-connecting-ip",
    "true-client-ip",
  ] as const) {
    const value = headers.get(headerName)?.trim();
    if (value) {
      return value;
    }
  }

  return null;
}

export function resolveOrganizationIdFromSiteOrganizations(
  organizationIds: readonly (string | null | undefined)[]
): string | null {
  const distinct = [
    ...new Set(
      organizationIds.filter(
        (organizationId): organizationId is string =>
          typeof organizationId === "string" && organizationId.length > 0
      )
    ),
  ];
  if (distinct.length === 1) {
    return distinct[0] ?? null;
  }
  return null;
}

export function permissionCodesForActiveRoles(
  at: Date,
  assignments: readonly ClinicalRoleAssignmentSnapshot[],
  rolePermissions: readonly RolePermissionGrant[]
): string[] {
  const activeRoleIds = new Set(
    assignments
      .filter((assignment) =>
        isAssignmentActiveAt(
          at,
          assignment.effectiveFrom,
          assignment.effectiveTo
        )
      )
      .map((assignment) => assignment.roleId)
  );

  return rolePermissions
    .filter((grant) => activeRoleIds.has(grant.roleId))
    .map((grant) => grant.code);
}

export function buildActorAccessContext(input: {
  at: Date;
  userId: string;
  assignments: readonly ClinicalRoleAssignmentSnapshot[];
  rolePermissions: readonly RolePermissionGrant[];
  organizationId: string | null;
  practitionerId: string | null;
  isImpersonating: boolean;
  impersonatedByUserId: string | null;
  rawIp: string | null | undefined;
  userAgent: string | null | undefined;
  accessChannel: AccessChannel;
}): ActorAccessContext {
  const activeAssignments = input.assignments.filter((assignment) =>
    isAssignmentActiveAt(
      input.at,
      assignment.effectiveFrom,
      assignment.effectiveTo
    )
  );

  const clinicalRoleCodes = [
    ...new Set(activeAssignments.map((assignment) => assignment.roleCode)),
  ].sort((a, b) => a.localeCompare(b));

  const permissionCodes = permissionCodesForActiveRoles(
    input.at,
    input.assignments,
    input.rolePermissions
  );

  return {
    userId: input.userId,
    clinicalRoleCodes,
    permissions: unionPermissionCodes(permissionCodes),
    siteScope: resolveSiteAccessScope(activeAssignments),
    organizationId: input.organizationId,
    practitionerId: input.practitionerId,
    isImpersonating: input.isImpersonating,
    impersonatedByUserId: input.impersonatedByUserId,
    hashedIp: hashIpAddress(input.rawIp),
    userAgent: input.userAgent?.trim() || null,
    accessChannel: input.accessChannel,
  };
}

export function actorHasPermission(
  actor: ActorAccessContext,
  permissionCode: string
): boolean {
  return actor.permissions.has(permissionCode);
}

export async function getActorAccessContext(
  context: Context
): Promise<ActorAccessContext | null> {
  const cached = context as ContextWithAccessCache;
  if (!cached[ACCESS_CONTEXT_PROMISE]) {
    cached[ACCESS_CONTEXT_PROMISE] = resolveActorAccessContext(context);
  }
  return await cached[ACCESS_CONTEXT_PROMISE];
}

export async function getUserPermissions(
  context: Context
): Promise<readonly string[]> {
  const actor = await getActorAccessContext(context);
  if (!actor) {
    return [];
  }
  return [...actor.permissions].sort((a, b) => a.localeCompare(b));
}

export async function getActiveClinicalRoles(
  context: Context
): Promise<readonly string[]> {
  const actor = await getActorAccessContext(context);
  return actor?.clinicalRoleCodes ?? [];
}

/**
 * Site ids the actor may access, or `null` for organization-wide scope.
 *
 * Returns `[]` when there is no authenticated actor (unauthenticated / no session).
 * Returns `null` when the actor has organization-wide site access (any assignment with
 * `site_id` null). Returns a (possibly empty) list of site ids for site-bound assignments.
 */
export async function getUserSites(
  context: Context
): Promise<readonly string[] | null> {
  const actor = await getActorAccessContext(context);
  if (!actor) {
    return [];
  }
  if (actor.siteScope.kind === "organization-wide") {
    return null;
  }
  return actor.siteScope.siteIds;
}

export async function getLinkedPractitioner(
  context: Context
): Promise<string | null> {
  const actor = await getActorAccessContext(context);
  return actor?.practitionerId ?? null;
}

async function resolveActorAccessContext(
  context: Context
): Promise<ActorAccessContext | null> {
  const userId = context.session?.user?.id;
  if (!userId) {
    return null;
  }

  const now = new Date();
  const accessChannel = context.accessChannel ?? "orpc";
  const impersonation = parseImpersonationFromSession(context.session);
  const rawIp =
    context.clientIp ??
    resolveClientIpFromHeaders(context.headers, {
      trustProxy: context.trustProxy ?? false,
    }) ??
    readSessionIpAddress(context.session);
  const userAgent =
    context.userAgent ?? context.headers.get("user-agent") ?? null;

  const [assignments, practitionerLink] = await Promise.all([
    loadActiveClinicalRoleAssignments(context, userId, now),
    loadActivePractitionerLink(context, userId, now),
  ]);

  const roleIds = [
    ...new Set(assignments.map((assignment) => assignment.roleId)),
  ];
  const rolePermissions = await loadPermissionCodesForRoles(context, roleIds);

  const practitionerId = practitionerLink?.practitionerId ?? null;
  const siteScope = resolveSiteAccessScope(assignments);
  const organizationId = await resolveOrganizationId(context, {
    now,
    practitionerId,
    siteScope,
  });

  return buildActorAccessContext({
    at: now,
    userId,
    assignments,
    rolePermissions,
    organizationId,
    practitionerId,
    isImpersonating: impersonation.isImpersonating,
    impersonatedByUserId: impersonation.impersonatedByUserId,
    rawIp,
    userAgent,
    accessChannel,
  });
}

async function loadActiveClinicalRoleAssignments(
  context: Context,
  userId: string,
  at: Date
): Promise<ClinicalRoleAssignmentSnapshot[]> {
  const rows = await context.db
    .select({
      roleId: userClinicalRole.roleId,
      roleCode: clinicalRole.code,
      siteId: userClinicalRole.siteId,
      effectiveFrom: userClinicalRole.effectiveFrom,
      effectiveTo: userClinicalRole.effectiveTo,
    })
    .from(userClinicalRole)
    .innerJoin(clinicalRole, eq(userClinicalRole.roleId, clinicalRole.id))
    .where(
      and(
        eq(userClinicalRole.userId, userId),
        lte(userClinicalRole.effectiveFrom, at),
        or(
          isNull(userClinicalRole.effectiveTo),
          gt(userClinicalRole.effectiveTo, at)
        )
      )
    );

  return rows;
}

async function loadPermissionCodesForRoles(
  context: Context,
  roleIds: readonly string[]
): Promise<RolePermissionGrant[]> {
  if (roleIds.length === 0) {
    return [];
  }

  const rows = await context.db
    .select({
      roleId: rolePermission.roleId,
      code: permission.code,
    })
    .from(rolePermission)
    .innerJoin(permission, eq(rolePermission.permissionId, permission.id))
    .where(inArray(rolePermission.roleId, [...roleIds]));

  return rows;
}

async function loadActivePractitionerLink(
  context: Context,
  userId: string,
  at: Date
): Promise<{ practitionerId: string } | null> {
  const [row] = await context.db
    .select({ practitionerId: userPractitionerLink.practitionerId })
    .from(userPractitionerLink)
    .where(
      and(
        eq(userPractitionerLink.userId, userId),
        lte(userPractitionerLink.effectiveFrom, at),
        or(
          isNull(userPractitionerLink.effectiveTo),
          gt(userPractitionerLink.effectiveTo, at)
        )
      )
    )
    .orderBy(desc(userPractitionerLink.effectiveFrom))
    .limit(1);

  return row ?? null;
}

async function resolveOrganizationId(
  context: Context,
  input: {
    now: Date;
    practitionerId: string | null;
    siteScope: SiteAccessScope;
  }
): Promise<string | null> {
  if (input.practitionerId) {
    const [roleRow] = await context.db
      .select({ organizationId: practitionerRole.organizationId })
      .from(practitionerRole)
      .where(
        and(
          eq(practitionerRole.practitionerId, input.practitionerId),
          lte(practitionerRole.startAt, input.now),
          or(
            isNull(practitionerRole.endAt),
            gt(practitionerRole.endAt, input.now)
          )
        )
      )
      .orderBy(desc(practitionerRole.startAt))
      .limit(1);

    if (roleRow?.organizationId) {
      return roleRow.organizationId;
    }
  }

  if (input.siteScope.kind === "sites" && input.siteScope.siteIds.length > 0) {
    const siteRows = await context.db
      .select({ organizationId: site.organizationId })
      .from(site)
      .where(inArray(site.id, [...input.siteScope.siteIds]));

    return resolveOrganizationIdFromSiteOrganizations(
      siteRows.map((row) => row.organizationId)
    );
  }

  return null;
}
