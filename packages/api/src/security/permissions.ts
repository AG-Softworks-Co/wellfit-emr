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
  /**
   * Maestro institucional: organizaciones, sedes, unidades de servicio,
   * profesionales, aseguradoras y roles asistenciales. La lectura la necesita
   * casi todo el mundo (selector de sede, aseguradora al crear una cobertura,
   * profesional en la agenda); la escritura es un acto administrativo y queda
   * solo en `security_admin`. El registro de un profesional incluye su
   * documento, asi que tambien es dato personal, no solo configuracion.
   */
  FACILITIES_READ: "facilities.read",
  FACILITIES_WRITE: "facilities.write",
  SCHEDULING_READ: "scheduling.read",
  /**
   * Exceder la capacidad de una agenda (sobrecupo).
   *
   * Es autoridad propia, ni `scheduling.manage` ni `patients.write` a secas.
   * Antes el procedimiento pedia `scheduling.manage` ademas del acceso al
   * paciente, y esos dos no coinciden en ningun rol: el sobrecupo quedaba
   * inalcanzable para los nueve. Quien abre un cupo de mas es el mostrador,
   * que es donde llega la peticion y donde se escribe la justificacion.
   */
  SCHEDULING_OVERBOOK: "scheduling.overbook",
  SCHEDULING_MANAGE: "scheduling.manage",
  /**
   * Ver la agenda de **cualquier** profesional, no solo la propia.
   *
   * Separa dos cosas que `scheduling.read` juntaba y que no son la misma: un
   * medico necesita leer agenda —la suya— y el mostrador necesita leerla toda.
   * Compartiendo permiso, el servidor no podia distinguirlos, y `practitionerId`
   * quedaba como un filtro que decidia el cliente: quien lo omitia recibia la
   * sede entera y quien ponia el identificador de otro recibia su agenda.
   *
   * Sin este permiso, el alcance lo impone el vinculo usuario→profesional.
   */
  SCHEDULING_VIEW_ANY_AGENDA: "scheduling.view_any_agenda",
  BILLING_READ: "billing.read",
  BILLING_WRITE: "billing.write",
  RIPS_READ: "rips.read",
  RIPS_SYNC: "rips.sync",
  RIPS_EXPORT: "rips.export",
  IHCE_READ: "ihce.read",
  IHCE_EXPORT: "ihce.export",
  AUDIT_READ: "audit.read",
  AUDIT_WRITE_INTERNAL: "audit.write_internal",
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
  /** Maestro de Agenda: administra disponibilidad, parrillas y bloqueos. */
  SCHEDULING_ADMIN: "scheduling_admin",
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
    P.FACILITIES_READ,
    P.SCHEDULING_READ,
    P.IHCE_READ,
    P.IHCE_EXPORT,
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
    P.FACILITIES_READ,
    P.SCHEDULING_READ,
  ],
  /**
   * Admisionista: identifica al paciente y agenda su cita. No abre atenciones
   * ni accede al contenido clinico del expediente.
   */
  [CLINICAL_ROLES.RECEPTION]: [
    P.SCHEDULING_VIEW_ANY_AGENDA,
    P.PATIENTS_READ,
    P.PATIENTS_WRITE,
    P.FACILITIES_READ,
    P.SCHEDULING_READ,
    P.SCHEDULING_OVERBOOK,
  ],
  /**
   * Maestro de Agenda: administra parrillas, cupos y bloqueos de toda la
   * institucion. No recibe permisos sobre pacientes ni atenciones, asi que el
   * calendario maestro le muestra la ocupacion sin datos del paciente.
   */
  [CLINICAL_ROLES.SCHEDULING_ADMIN]: [
    P.SCHEDULING_VIEW_ANY_AGENDA,
    P.FACILITIES_READ,
    P.SCHEDULING_READ,
    P.SCHEDULING_MANAGE,
  ],
  [CLINICAL_ROLES.BILLING]: [
    P.SCHEDULING_VIEW_ANY_AGENDA,
    P.PATIENTS_READ,
    P.ENCOUNTERS_READ,
    P.BILLING_READ,
    P.BILLING_WRITE,
    P.RIPS_READ,
    P.RIPS_SYNC,
    P.RIPS_EXPORT,
    P.ATTACHMENTS_READ,
    P.FACILITIES_READ,
  ],
  [CLINICAL_ROLES.AUDITOR]: [
    P.SCHEDULING_VIEW_ANY_AGENDA,
    P.PATIENTS_READ,
    P.ENCOUNTERS_READ,
    P.CLINICAL_RECORDS_READ,
    P.CLINICAL_DOCUMENTS_READ,
    P.ATTACHMENTS_READ,
    P.ATTACHMENTS_DOWNLOAD,
    P.BILLING_READ,
    P.RIPS_READ,
    P.SCHEDULING_READ,
    P.IHCE_READ,
    P.AUDIT_READ,
    P.AUDIT_WRITE_INTERNAL,
    P.FACILITIES_READ,
  ],
  [CLINICAL_ROLES.SECURITY_ADMIN]: [
    P.SCHEDULING_VIEW_ANY_AGENDA,
    P.AUDIT_READ,
    P.AUDIT_WRITE_INTERNAL,
    P.ADMIN_USERS_READ,
    P.ADMIN_USERS_MANAGE,
    P.FACILITIES_READ,
    P.FACILITIES_WRITE,
    P.RIPS_READ,
    P.RIPS_SYNC,
    P.SCHEDULING_READ,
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
