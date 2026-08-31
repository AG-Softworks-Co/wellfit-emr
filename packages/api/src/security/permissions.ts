/**
 * Clinical RBAC permission codes and role matrix (Issue #2).
 * Source of truth for DB seed sync (`permission`, `clinical_role`, `role_permission`).
 * Enforced via `permissionProcedure` / scoped middleware and `authorize.ts` helpers.
 */

export const PERMISSIONS = {
  PATIENTS_READ: "patients.read",
  PATIENTS_WRITE: "patients.write",
  ENCOUNTERS_READ: "encounters.read",
  ENCOUNTERS_WRITE: "encounters.write",
  CLINICAL_RECORDS_READ: "clinical_records.read",
  CLINICAL_RECORDS_WRITE: "clinical_records.write",
  CLINICAL_DOCUMENTS_READ: "clinical_documents.read",
  CLINICAL_DOCUMENTS_WRITE: "clinical_documents.write",
  CLINICAL_DOCUMENTS_SIGN: "clinical_documents.sign",
  ATTACHMENTS_READ: "attachments.read",
  ATTACHMENTS_WRITE: "attachments.write",
  ATTACHMENTS_DOWNLOAD: "attachments.download",
  BILLING_READ: "billing.read",
  BILLING_WRITE: "billing.write",
  RIPS_READ: "rips.read",
  RIPS_SYNC: "rips.sync",
  RIPS_EXPORT: "rips.export",
  IHCE_READ: "ihce.read",
  IHCE_EXPORT: "ihce.export",
  AUDIT_READ: "audit.read",
  AUDIT_WRITE_INTERNAL: "audit.write_internal",
  SCHEDULING_READ: "scheduling.read",
  SCHEDULING_MANAGE: "scheduling.manage",
  APPOINTMENTS_OVERRIDE: "appointments.override",
  ADMIN_USERS_READ: "admin.users.read",
  ADMIN_USERS_MANAGE: "admin.users.manage",
  SUPPORT_IMPERSONATE: "support.impersonate",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

/** Stable codes aligned with `clinical_role.code` for seed and authorization. */
export const CLINICAL_ROLES = {
  PHYSICIAN: "physician",
  NURSE: "nurse",
  RECEPTION: "reception",
  /**
   * Superiores de la agenda: gestionan parrillas/bloques/tipos y pueden forzar
   * movimientos de citas (override) que la recepción no puede hacer.
   */
  SCHEDULING_SUPERVISOR: "scheduling_supervisor",
  BILLING: "billing",
  AUDITOR: "auditor",
  SECURITY_ADMIN: "security_admin",
  PATIENT_PORTAL: "patient_portal",
  SUPPORT: "support",
} as const;

export type ClinicalRole = (typeof CLINICAL_ROLES)[keyof typeof CLINICAL_ROLES];

const PERMISSION_VALUES = Object.values(PERMISSIONS);

/** Compile-time guard: `ALL_PERMISSIONS` cannot drift from `PERMISSIONS`. */
type _PermissionCatalogGuard = [Permission] extends [
  (typeof PERMISSION_VALUES)[number],
]
  ? [(typeof PERMISSION_VALUES)[number]] extends [Permission]
    ? true
    : never
  : never;

export type EnsurePermissionCatalogInSync = _PermissionCatalogGuard;

/** All permission codes in deterministic order (for DB sync and audits). */
export const ALL_PERMISSIONS: readonly Permission[] = [
  ...PERMISSION_VALUES,
].sort((a, b) => a.localeCompare(b));

const P = PERMISSIONS;

/** Default grants per role; site-scoped overrides use `user_clinical_role` in a later phase. */
export const ROLE_PERMISSION_MATRIX: Record<
  ClinicalRole,
  readonly Permission[]
> = {
  [CLINICAL_ROLES.PHYSICIAN]: [
    P.PATIENTS_READ,
    P.PATIENTS_WRITE,
    P.ENCOUNTERS_READ,
    P.ENCOUNTERS_WRITE,
    P.CLINICAL_RECORDS_READ,
    P.CLINICAL_RECORDS_WRITE,
    P.CLINICAL_DOCUMENTS_READ,
    P.CLINICAL_DOCUMENTS_WRITE,
    P.CLINICAL_DOCUMENTS_SIGN,
    P.ATTACHMENTS_READ,
    P.ATTACHMENTS_WRITE,
    P.ATTACHMENTS_DOWNLOAD,
    P.BILLING_READ,
    P.IHCE_READ,
    P.IHCE_EXPORT,
    P.SCHEDULING_READ,
    P.APPOINTMENTS_OVERRIDE,
  ],
  [CLINICAL_ROLES.NURSE]: [
    P.PATIENTS_READ,
    P.PATIENTS_WRITE,
    P.ENCOUNTERS_READ,
    P.ENCOUNTERS_WRITE,
    P.CLINICAL_RECORDS_READ,
    P.CLINICAL_RECORDS_WRITE,
    P.CLINICAL_DOCUMENTS_READ,
    P.CLINICAL_DOCUMENTS_WRITE,
    P.CLINICAL_DOCUMENTS_SIGN,
    P.ATTACHMENTS_READ,
    P.ATTACHMENTS_WRITE,
    P.ATTACHMENTS_DOWNLOAD,
    P.SCHEDULING_READ,
  ],
  /**
   * Admisión: identifica al paciente y agenda citas dentro de las reglas de la
   * agenda (hard-block). No abre atenciones ni accede al contenido clínico.
   */
  [CLINICAL_ROLES.RECEPTION]: [
    P.PATIENTS_READ,
    P.PATIENTS_WRITE,
    P.SCHEDULING_READ,
  ],
  /**
   * Supervisor de Agenda: superior de la admisión. Administra parrillas,
   * bloqueos y tipos de cita (`scheduling.manage`) y puede forzar movimientos
   * de citas aunque rompan las reglas de la agenda (`appointments.override`).
   */
  [CLINICAL_ROLES.SCHEDULING_SUPERVISOR]: [
    P.PATIENTS_READ,
    P.PATIENTS_WRITE,
    P.SCHEDULING_READ,
    P.SCHEDULING_MANAGE,
    P.APPOINTMENTS_OVERRIDE,
  ],
  [CLINICAL_ROLES.BILLING]: [
    P.PATIENTS_READ,
    P.ENCOUNTERS_READ,
    P.BILLING_READ,
    P.BILLING_WRITE,
    P.RIPS_READ,
    P.RIPS_SYNC,
    P.RIPS_EXPORT,
    P.ATTACHMENTS_READ,
  ],
  [CLINICAL_ROLES.AUDITOR]: [
    P.PATIENTS_READ,
    P.ENCOUNTERS_READ,
    P.CLINICAL_RECORDS_READ,
    P.CLINICAL_DOCUMENTS_READ,
    P.ATTACHMENTS_READ,
    P.ATTACHMENTS_DOWNLOAD,
    P.BILLING_READ,
    P.RIPS_READ,
    P.IHCE_READ,
    P.AUDIT_READ,
    P.AUDIT_WRITE_INTERNAL,
  ],
  [CLINICAL_ROLES.SECURITY_ADMIN]: [
    P.AUDIT_READ,
    P.AUDIT_WRITE_INTERNAL,
    P.ADMIN_USERS_READ,
    P.ADMIN_USERS_MANAGE,
    P.RIPS_READ,
    P.RIPS_SYNC,
    P.SCHEDULING_MANAGE,
  ],
  [CLINICAL_ROLES.PATIENT_PORTAL]: [
    P.PATIENTS_READ,
    P.ENCOUNTERS_READ,
    P.CLINICAL_DOCUMENTS_READ,
    P.ATTACHMENTS_READ,
    P.ATTACHMENTS_DOWNLOAD,
  ],
  [CLINICAL_ROLES.SUPPORT]: [
    P.ADMIN_USERS_READ,
    P.AUDIT_READ,
    P.SUPPORT_IMPERSONATE,
  ],
};

const rolePermissionSets = Object.fromEntries(
  Object.entries(ROLE_PERMISSION_MATRIX).map(([role, permissions]) => [
    role,
    new Set(permissions),
  ])
) as Record<ClinicalRole, Set<Permission>>;

export function isClinicalRole(value: string): value is ClinicalRole {
  return Object.values(CLINICAL_ROLES).includes(value as ClinicalRole);
}

export function isPermission(value: string): value is Permission {
  return (ALL_PERMISSIONS as readonly string[]).includes(value);
}

export function getPermissionsForRole(
  role: ClinicalRole
): readonly Permission[] {
  return ROLE_PERMISSION_MATRIX[role];
}

export function roleHasPermission(
  role: ClinicalRole,
  permission: Permission
): boolean {
  return rolePermissionSets[role].has(permission);
}

/** String-based check for DB/API payloads; returns false for unknown role or permission codes. */
export function roleHasPermissionCode(
  roleCode: string,
  permissionCode: string
): boolean {
  if (!(isClinicalRole(roleCode) && isPermission(permissionCode))) {
    return false;
  }
  return roleHasPermission(roleCode, permissionCode);
}
