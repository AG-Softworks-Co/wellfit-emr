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
  /**
   * Entregar medicamento prescrito, y registrar su devolucion.
   *
   * Dispensar es un acto con responsable, y hasta hoy no lo tenia: la puerta la
   * guardaba `clinical_records.write`, que tienen medico y enfermeria, asi que
   * **quien prescribe podia dispensarse a si mismo lo que acababa de recetar**.
   * Separar la orden de la entrega es la barrera; no se pone para incomodar a
   * nadie sino porque las dos manos que revisan una receta valen mas que una.
   *
   * No incluye modificar la prescripcion: farmacia puede rechazarla con motivo,
   * que es otra cosa y deja rastro.
   */
  /**
   * Prescribir. Permiso PROPIO desde el bloque de roles clinicos.
   *
   * Hasta hoy prescribir iba montado sobre `clinical_records.write`, que es el
   * permiso de escribir en el expediente. Son cosas distintas: documentar una
   * atencion y ordenar un farmaco no requieren la misma habilitacion, y
   * mezclarlas hacia imposible dar de alta a una psicologa o a una
   * nutricionista sin darles de paso la receta.
   *
   * Ese era el motivo real de que GAP-ROL-001 no se pudiera cerrar: no faltaban
   * roles, faltaba separar este permiso para poder describirlos.
   */
  PRESCRIPTIONS_WRITE: "prescriptions.write",
  PHARMACY_DISPENSE: "pharmacy.dispense",
  BILLING_READ: "billing.read",
  BILLING_WRITE: "billing.write",
  /**
   * IHCE/RENHICE: el intercambio de historia clinica electronica peruano
   * (Ley 30024). Aqui vivian ademas `rips.read`, `rips.sync` y `rips.export`,
   * que se retiraron con el modulo RIPS: eran permisos sobre un informe de
   * normativa colombiana que el generador ya se negaba a producir.
   */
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
  /**
   * Farmacia: dispensa lo prescrito y registra lo que salio.
   *
   * Ve la receta, el paciente y sus alergias **para poder frenar**; no la
   * historia completa. Sin escritura clinica: la entrega la autoriza
   * `pharmacy.dispense`, no `encounters.write`, porque dispensar no es
   * documentar la atencion de otro.
   */
  PHARMACY: "pharmacy",
  /**
   * Las cuatro profesiones que no tenian rol propio (GAP-ROL-001).
   *
   * Hasta ahora una psicologa y una nutricionista llevaban `role_code:
   * physician`. No era un descuido —el rol es el de ACCESO y ese valor decia la
   * verdad sobre lo que podian hacer— pero lo que podian hacer era demasiado:
   * incluia prescribir. La columna decia la verdad porque el sistema estaba
   * mal, no al reves.
   *
   * Se declaran con el criterio que ya uso `PHARMACY`: lo justo para trabajar y
   * nada mas. Ninguno recibe `prescriptions.write`.
   *
   * OJO CON LO QUE ESTO CIERRA Y LO QUE NO. Cierra que la columna mienta sobre
   * la profesion. NO cierra ROLE-GAP-003, que pregunta cual es el limite exacto
   * de permisos de una psicologa frente a un medico: eso lo firma un
   * responsable clinico, no se deduce. Mientras tanto el conjunto es
   * conservador a proposito — si falta un permiso, alguien pide que se lo den y
   * queda constancia; si sobra, nadie se entera.
   */
  PSYCHOLOGY: "psychology",
  NUTRITION: "nutrition",
  LABORATORY: "laboratory",
  IMAGING: "imaging",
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
    P.PRESCRIPTIONS_WRITE,
    P.FACILITIES_READ,
    P.SCHEDULING_READ,
    P.IHCE_READ,
    P.IHCE_EXPORT,
  ],
  /**
   * Enfermeria NO recibe `prescriptions.write`, y conviene decir que esto es un
   * CAMBIO de comportamiento, no una omision.
   *
   * Mientras prescribir iba sobre `clinical_records.write`, enfermeria podia
   * crear una orden de medicacion — nadie lo decidio, salio de que los dos
   * hechos compartian permiso. Al separarlos hay que elegir, y la eleccion
   * conservadora es no concederlo: administrar lo prescrito
   * (`clinical_records.write` lo cubre) no es lo mismo que prescribir.
   *
   * Si en este centro enfermeria debe prescribir en algun supuesto, se concede
   * con nombre y firma. Lo que no puede volver a pasar es que lo tenga porque
   * nadie miro.
   */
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
  /**
   * Lo justo para dispensar con criterio y nada mas.
   *
   * `patients.read` y `clinical_records.read` estan porque una entrega a ciegas
   * no se puede frenar: quien dispensa necesita ver la receta y las alergias
   * del paciente. No hay `patients.write` ni `encounters.write` —farmacia no
   * corrige el expediente de nadie— ni `clinical_documents.read`: la historia
   * completa no hace falta para entregar un frasco.
   */
  [CLINICAL_ROLES.PHARMACY]: [
    P.PATIENTS_READ,
    P.ENCOUNTERS_READ,
    P.CLINICAL_RECORDS_READ,
    P.PHARMACY_DISPENSE,
    P.FACILITIES_READ,
  ],
  /**
   * Psicologia y nutricion: consulta propia, expediente propio, sin receta.
   *
   * Atienden, documentan y firman su propia nota, que es lo que hacian ya
   * disfrazadas de `physician`. Lo que pierden respecto de aquel disfraz es
   * exactamente lo que no les correspondia: `prescriptions.write`, y la
   * exportacion IHCE, que es un acto de interoperabilidad institucional y no
   * parte de la consulta.
   */
  [CLINICAL_ROLES.PSYCHOLOGY]: [
    P.PATIENTS_READ,
    P.ENCOUNTERS_READ,
    P.ENCOUNTERS_WRITE,
    P.CLINICAL_RECORDS_READ,
    P.CLINICAL_RECORDS_WRITE,
    P.CLINICAL_DOCUMENTS_READ,
    P.CLINICAL_DOCUMENTS_WRITE,
    P.CLINICAL_DOCUMENTS_SIGN,
    P.ATTACHMENTS_READ,
    P.ATTACHMENTS_WRITE,
    P.FACILITIES_READ,
    P.SCHEDULING_READ,
  ],
  [CLINICAL_ROLES.NUTRITION]: [
    P.PATIENTS_READ,
    P.ENCOUNTERS_READ,
    P.ENCOUNTERS_WRITE,
    P.CLINICAL_RECORDS_READ,
    P.CLINICAL_RECORDS_WRITE,
    P.CLINICAL_DOCUMENTS_READ,
    P.CLINICAL_DOCUMENTS_WRITE,
    P.CLINICAL_DOCUMENTS_SIGN,
    P.ATTACHMENTS_READ,
    P.ATTACHMENTS_WRITE,
    P.FACILITIES_READ,
    P.SCHEDULING_READ,
  ],
  /**
   * Laboratorio e imagenologia: reciben la solicitud y devuelven el resultado.
   *
   * Sin `encounters.write` a proposito: no documentan la atencion de otro, la
   * informan. `clinical_records.write` es lo que les deja registrar el
   * resultado; `attachments.write`, adjuntar el informe o la imagen. No hay
   * `clinical_documents.sign` porque el informe se firma por su propia via, ni
   * `patients.write`: quien procesa una muestra no corrige la ficha del
   * paciente.
   */
  [CLINICAL_ROLES.LABORATORY]: [
    P.PATIENTS_READ,
    P.ENCOUNTERS_READ,
    P.CLINICAL_RECORDS_READ,
    P.CLINICAL_RECORDS_WRITE,
    P.ATTACHMENTS_READ,
    P.ATTACHMENTS_WRITE,
    P.FACILITIES_READ,
    P.SCHEDULING_READ,
  ],
  [CLINICAL_ROLES.IMAGING]: [
    P.PATIENTS_READ,
    P.ENCOUNTERS_READ,
    P.CLINICAL_RECORDS_READ,
    P.CLINICAL_RECORDS_WRITE,
    P.ATTACHMENTS_READ,
    P.ATTACHMENTS_WRITE,
    P.ATTACHMENTS_DOWNLOAD,
    P.FACILITIES_READ,
    P.SCHEDULING_READ,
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
