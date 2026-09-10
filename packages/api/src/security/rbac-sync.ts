import type { createDb } from "@ibt-his-platform/db";
import {
  clinicalRole,
  permission,
  rolePermission,
} from "@ibt-his-platform/db/schema/clinical";
import { and, eq, inArray, notInArray } from "drizzle-orm";

import {
  ALL_PERMISSIONS,
  CLINICAL_ROLES,
  type ClinicalRole,
  type Permission,
  ROLE_PERMISSION_MATRIX,
} from "./permissions";

export type RbacDatabase = ReturnType<typeof createDb>;

type RbacExecutor = Pick<
  RbacDatabase,
  "select" | "insert" | "update" | "delete"
>;

/** Stable primary keys derived from matrix codes (safe to re-run). */
export function clinicalRoleId(code: ClinicalRole): string {
  return `rbac-role:${code}`;
}

export function permissionId(code: Permission): string {
  return `rbac-perm:${code}`;
}

export function rolePermissionId(
  roleCode: ClinicalRole,
  permissionCode: Permission
): string {
  return `rbac-rp:${roleCode}:${permissionCode}`;
}

const ROLE_CATALOG: Record<
  ClinicalRole,
  { name: string; scope: "site" | "organization" | "patient" }
> = {
  [CLINICAL_ROLES.PHYSICIAN]: {
    name: "Médico tratante",
    scope: "site",
  },
  [CLINICAL_ROLES.NURSE]: {
    name: "Enfermería",
    scope: "site",
  },
  [CLINICAL_ROLES.RECEPTION]: {
    name: "Admisión",
    scope: "site",
  },
  [CLINICAL_ROLES.SCHEDULING_ADMIN]: {
    name: "Maestro de Agenda",
    scope: "site",
  },
  [CLINICAL_ROLES.BILLING]: {
    name: "Facturación",
    scope: "site",
  },
  [CLINICAL_ROLES.AUDITOR]: {
    name: "Auditoría interna",
    scope: "organization",
  },
  [CLINICAL_ROLES.SECURITY_ADMIN]: {
    name: "Administración de seguridad",
    scope: "organization",
  },
  [CLINICAL_ROLES.PATIENT_PORTAL]: {
    name: "Portal del paciente",
    scope: "patient",
  },
  [CLINICAL_ROLES.SUPPORT]: {
    name: "Soporte técnico",
    scope: "organization",
  },
  [CLINICAL_ROLES.PHARMACY]: {
    name: "Farmacia",
    scope: "site",
  },
  [CLINICAL_ROLES.PSYCHOLOGY]: {
    name: "Psicología",
    scope: "site",
  },
  [CLINICAL_ROLES.NUTRITION]: {
    name: "Nutrición",
    scope: "site",
  },
  [CLINICAL_ROLES.LABORATORY]: {
    name: "Laboratorio",
    scope: "site",
  },
  [CLINICAL_ROLES.IMAGING]: {
    name: "Imagenología",
    scope: "site",
  },
};

const RESOURCE_LABELS: Record<string, string> = {
  patients: "Pacientes",
  encounters: "Atenciones",
  clinical_records: "Registros clínicos",
  clinical_documents: "Documentos clínicos",
  attachments: "Anexos",
  billing: "Facturación",
  pharmacy: "Farmacia",
  ihce: "Paquetes IHCE",
  audit: "Auditoría",
  admin: "Administración",
  support: "Soporte",
};

const ACTION_LABELS: Record<string, string> = {
  read: "lectura",
  write: "escritura",
  sign: "firma",
  download: "descarga",
  export: "exportación",
  manage: "administración",
  dispense: "dispensación",
  impersonate: "impersonación",
  write_internal: "escritura interna",
};

export function permissionDisplayName(code: Permission): string {
  const parts = code.split(".");
  const action = parts.at(-1) ?? code;
  const resourceKey = parts.slice(0, -1).join(".");
  const resource =
    RESOURCE_LABELS[resourceKey] ?? resourceKey.replaceAll("_", " ");
  const actionLabel = ACTION_LABELS[action] ?? action;
  return `${resource} — ${actionLabel}`;
}

export interface RbacSyncMutationCounts {
  inserted: number;
  updated: number;
}

export interface RbacSyncResult {
  permissions: RbacSyncMutationCounts;
  rolePermissions: { inserted: number; deleted: number };
  roles: RbacSyncMutationCounts;
}

export interface ExpectedRbacCounts {
  permissions: number;
  rolePermissions: number;
  roles: number;
}

export function getExpectedRbacCounts(): ExpectedRbacCounts {
  const rolePermissions = Object.values(ROLE_PERMISSION_MATRIX).reduce(
    (sum, grants) => sum + grants.length,
    0
  );

  return {
    permissions: ALL_PERMISSIONS.length,
    roles: Object.values(CLINICAL_ROLES).length,
    rolePermissions,
  };
}

function buildPermissionRows() {
  return ALL_PERMISSIONS.map((code) => ({
    id: permissionId(code),
    code,
    name: permissionDisplayName(code),
  }));
}

function buildRoleRows() {
  return (Object.values(CLINICAL_ROLES) as ClinicalRole[]).map((code) => {
    const meta = ROLE_CATALOG[code];
    return {
      id: clinicalRoleId(code),
      code,
      name: meta.name,
      scope: meta.scope,
    };
  });
}

function buildRolePermissionRows(
  roleIdsByCode: ReadonlyMap<ClinicalRole, string>,
  permissionIdsByCode: ReadonlyMap<Permission, string>
) {
  const rows: {
    id: string;
    roleId: string;
    permissionId: string;
  }[] = [];

  for (const [roleCode, grants] of Object.entries(ROLE_PERMISSION_MATRIX) as [
    ClinicalRole,
    readonly Permission[],
  ][]) {
    const roleId = roleIdsByCode.get(roleCode);
    if (!roleId) {
      throw new Error(`Missing synced clinical role: ${roleCode}`);
    }
    for (const permissionCode of grants) {
      const syncedPermissionId = permissionIdsByCode.get(permissionCode);
      if (!syncedPermissionId) {
        throw new Error(`Missing synced permission: ${permissionCode}`);
      }
      rows.push({
        id: rolePermissionId(roleCode, permissionCode),
        roleId,
        permissionId: syncedPermissionId,
      });
    }
  }

  return rows;
}

/**
 * Idempotently syncs `permission`, `clinical_role`, and `role_permission` from
 * `permissions.ts`. Safe to run multiple times; removes stale matrix grants only.
 */
export async function syncRbacMatrix(
  database: RbacDatabase
): Promise<RbacSyncResult> {
  const result: RbacSyncResult = {
    permissions: { inserted: 0, updated: 0 },
    roles: { inserted: 0, updated: 0 },
    rolePermissions: { inserted: 0, deleted: 0 },
  };

  const permissionRows = buildPermissionRows();
  const roleRows = buildRoleRows();
  const roleIdsByCode = new Map<ClinicalRole, string>();
  const permissionIdsByCode = new Map<Permission, string>();

  await database.transaction(async (tx) => {
    for (const row of permissionRows) {
      const mutation = await upsertPermission(tx, row);
      result.permissions.inserted += mutation.inserted;
      result.permissions.updated += mutation.updated;
      permissionIdsByCode.set(row.code, mutation.id);
    }

    for (const row of roleRows) {
      const mutation = await upsertClinicalRole(tx, row);
      result.roles.inserted += mutation.inserted;
      result.roles.updated += mutation.updated;
      roleIdsByCode.set(row.code, mutation.id);
    }

    const rolePermissionRows = buildRolePermissionRows(
      roleIdsByCode,
      permissionIdsByCode
    );
    const managedRoleIds = [...roleIdsByCode.values()];
    const expectedRolePermissionIds = rolePermissionRows.map((row) => row.id);

    for (const row of rolePermissionRows) {
      const inserted = await upsertRolePermission(tx, row);
      if (inserted) {
        result.rolePermissions.inserted += 1;
      }
    }

    if (managedRoleIds.length > 0 && expectedRolePermissionIds.length > 0) {
      const deleted = await tx
        .delete(rolePermission)
        .where(
          and(
            inArray(rolePermission.roleId, managedRoleIds),
            notInArray(rolePermission.id, expectedRolePermissionIds)
          )
        )
        .returning({ id: rolePermission.id });
      result.rolePermissions.deleted = deleted.length;
    } else if (managedRoleIds.length > 0) {
      const deleted = await tx
        .delete(rolePermission)
        .where(inArray(rolePermission.roleId, managedRoleIds))
        .returning({ id: rolePermission.id });
      result.rolePermissions.deleted = deleted.length;
    }
  });

  return result;
}

type PermissionRow = ReturnType<typeof buildPermissionRows>[number];
type ClinicalRoleRow = ReturnType<typeof buildRoleRows>[number];
type RolePermissionRow = ReturnType<typeof buildRolePermissionRows>[number];
type RbacUpsertResult = RbacSyncMutationCounts & { id: string };

async function upsertPermission(
  tx: RbacExecutor,
  row: PermissionRow
): Promise<RbacUpsertResult> {
  const [existing] = await tx
    .select({
      id: permission.id,
      name: permission.name,
    })
    .from(permission)
    .where(eq(permission.code, row.code))
    .limit(1);

  if (!existing) {
    await tx.insert(permission).values(row);
    return { id: row.id, inserted: 1, updated: 0 };
  }

  if (existing.name !== row.name) {
    await tx
      .update(permission)
      .set({ name: row.name })
      .where(eq(permission.code, row.code));
    return { id: existing.id, inserted: 0, updated: 1 };
  }

  return { id: existing.id, inserted: 0, updated: 0 };
}

async function upsertClinicalRole(
  tx: RbacExecutor,
  row: ClinicalRoleRow
): Promise<RbacUpsertResult> {
  const [existing] = await tx
    .select({
      id: clinicalRole.id,
      name: clinicalRole.name,
      scope: clinicalRole.scope,
    })
    .from(clinicalRole)
    .where(eq(clinicalRole.code, row.code))
    .limit(1);

  if (!existing) {
    await tx.insert(clinicalRole).values(row);
    return { id: row.id, inserted: 1, updated: 0 };
  }

  if (existing.name !== row.name || existing.scope !== row.scope) {
    await tx
      .update(clinicalRole)
      .set({ name: row.name, scope: row.scope })
      .where(eq(clinicalRole.code, row.code));
    return { id: existing.id, inserted: 0, updated: 1 };
  }

  return { id: existing.id, inserted: 0, updated: 0 };
}

async function upsertRolePermission(
  tx: RbacExecutor,
  row: RolePermissionRow
): Promise<boolean> {
  const [existing] = await tx
    .select({ id: rolePermission.id })
    .from(rolePermission)
    .where(
      and(
        eq(rolePermission.roleId, row.roleId),
        eq(rolePermission.permissionId, row.permissionId)
      )
    )
    .limit(1);

  if (existing) {
    if (existing.id !== row.id) {
      await tx
        .update(rolePermission)
        .set({ id: row.id })
        .where(eq(rolePermission.id, existing.id));
    }
    return false;
  }

  await tx.insert(rolePermission).values(row);
  return true;
}
