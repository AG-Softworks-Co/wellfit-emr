import type { Permission } from "@/lib/permissions";
import { PERMISSIONS } from "@/lib/permissions";

/** Route access rule: `null` = any authenticated user. */
export type NavPermissionRule =
  | null
  | Permission
  | { any: readonly Permission[] };

export const ROUTE_PERMISSIONS: Record<string, NavPermissionRule> = {
  "/": null,
  // El asistente clinico consulta el expediente: exige alcance clinico.
  "/chat": PERMISSIONS.CLINICAL_RECORDS_READ,
  "/patients": PERMISSIONS.PATIENTS_READ,
  "/appointments": {
    any: [
      PERMISSIONS.ENCOUNTERS_READ,
      PERMISSIONS.ENCOUNTERS_WRITE,
      PERMISSIONS.PATIENTS_READ,
    ],
  },
  // Maestro de Agenda: parrillas y ocupación, sin datos de paciente.
  "/agenda/maestro": PERMISSIONS.SCHEDULING_READ,
  "/agenda/disponibilidad": PERMISSIONS.SCHEDULING_MANAGE,
  "/agenda/bloqueos": PERMISSIONS.SCHEDULING_MANAGE,
  // Admisión: trabaja con pacientes, por eso exige permiso sobre ellos.
  "/agenda/agendar": PERMISSIONS.PATIENTS_WRITE,
  "/agenda/admision": PERMISSIONS.PATIENTS_READ,
  "/agenda/confirmacion": PERMISSIONS.PATIENTS_READ,
  "/encounters": PERMISSIONS.ENCOUNTERS_READ,
  "/clinical-documents": PERMISSIONS.CLINICAL_DOCUMENTS_READ,
  "/consents": PERMISSIONS.CLINICAL_DOCUMENTS_READ,
  "/medication-orders": PERMISSIONS.CLINICAL_RECORDS_READ,
  "/service-requests": PERMISSIONS.CLINICAL_RECORDS_READ,
  "/interconsultations": PERMISSIONS.ENCOUNTERS_READ,
  "/incapacity-certificates": PERMISSIONS.CLINICAL_RECORDS_WRITE,
  "/attachments": PERMISSIONS.ATTACHMENTS_READ,
  "/audit-events": PERMISSIONS.AUDIT_READ,
  "/data-disclosures": PERMISSIONS.CLINICAL_DOCUMENTS_READ,
  "/regulatory-tasks": {
    any: [
      PERMISSIONS.CLINICAL_DOCUMENTS_READ,
      PERMISSIONS.RIPS_READ,
      PERMISSIONS.IHCE_READ,
      PERMISSIONS.ENCOUNTERS_READ,
    ],
  },
  "/patient-requests": PERMISSIONS.CLINICAL_DOCUMENTS_READ,
  "/retention-records": PERMISSIONS.AUDIT_READ,
  "/rips-exports": PERMISSIONS.RIPS_READ,
  "/ihce-bundles": PERMISSIONS.IHCE_READ,
  "/catalogs": {
    any: [
      PERMISSIONS.RIPS_READ,
      PERMISSIONS.RIPS_SYNC,
      PERMISSIONS.BILLING_READ,
    ],
  },
  "/facilities/organizations": {
    any: [
      PERMISSIONS.ENCOUNTERS_WRITE,
      PERMISSIONS.ADMIN_USERS_READ,
      PERMISSIONS.BILLING_READ,
    ],
  },
  "/facilities/payers": {
    any: [PERMISSIONS.BILLING_READ, PERMISSIONS.BILLING_WRITE],
  },
  "/facilities/sites": {
    any: [
      PERMISSIONS.ENCOUNTERS_WRITE,
      PERMISSIONS.ADMIN_USERS_READ,
      PERMISSIONS.BILLING_READ,
    ],
  },
  "/facilities/service-units": {
    any: [
      PERMISSIONS.ENCOUNTERS_WRITE,
      PERMISSIONS.ADMIN_USERS_READ,
      PERMISSIONS.BILLING_READ,
    ],
  },
  "/facilities/practitioners": {
    any: [
      PERMISSIONS.ENCOUNTERS_WRITE,
      PERMISSIONS.ADMIN_USERS_READ,
      PERMISSIONS.BILLING_READ,
    ],
  },
  "/facilities/practitioner-roles": {
    any: [PERMISSIONS.ADMIN_USERS_READ, PERMISSIONS.ADMIN_USERS_MANAGE],
  },
  "/admin/users": PERMISSIONS.ADMIN_USERS_READ,
  "/settings/security": null,
  "/forbidden": null,
};

const warnedUnmappedPaths = new Set<string>();
const ROUTE_PARENT_SEGMENT_PATTERN = /\/[^/]+$/;

/** Resolve permission rule for a path, inheriting from parent segments when needed. */
export function resolveRoutePermissionRule(
  path: string
): NavPermissionRule | undefined {
  if (path in ROUTE_PERMISSIONS) {
    return ROUTE_PERMISSIONS[path];
  }

  let current = path;
  while (current.includes("/")) {
    current = current.replace(ROUTE_PARENT_SEGMENT_PATTERN, "") || "/";
    if (current in ROUTE_PERMISSIONS) {
      return ROUTE_PERMISSIONS[current];
    }
  }

  return;
}

export function canAccessRoute(
  path: string,
  hasPermission: (code: string) => boolean
): boolean {
  const rule = resolveRoutePermissionRule(path);
  if (rule === undefined) {
    if (import.meta.env.DEV && !warnedUnmappedPaths.has(path)) {
      warnedUnmappedPaths.add(path);
      console.warn(
        `[nav-permissions] No permission rule for route "${path}" — access denied by default.`
      );
    }
    return false;
  }
  if (rule === null) {
    return true;
  }
  if (typeof rule === "string") {
    return hasPermission(rule);
  }
  return rule.any.some((code) => hasPermission(code));
}

export const QUICK_ACTION_PERMISSIONS: Record<string, NavPermissionRule> = {
  "/patients": PERMISSIONS.PATIENTS_WRITE,
  "/encounters": PERMISSIONS.ENCOUNTERS_WRITE,
  "/regulatory-tasks": ROUTE_PERMISSIONS["/regulatory-tasks"] ?? null,
  "/patient-requests": PERMISSIONS.CLINICAL_DOCUMENTS_READ,
  "/agenda/agendar": PERMISSIONS.PATIENTS_WRITE,
  "/catalogs": ROUTE_PERMISSIONS["/catalogs"] ?? null,
  "/admin/users": PERMISSIONS.ADMIN_USERS_READ,
};
