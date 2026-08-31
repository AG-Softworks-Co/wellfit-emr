import { describe, expect, test } from "bun:test";

import {
  ALL_PERMISSIONS,
  CLINICAL_ROLES,
  getPermissionsForRole,
  isClinicalRole,
  isPermission,
  PERMISSIONS,
  ROLE_PERMISSION_MATRIX,
  roleHasPermission,
  roleHasPermissionCode,
} from "./permissions";

describe("permissions catalog", () => {
  test("ALL_PERMISSIONS has 27 entries covering every PERMISSIONS value", () => {
    expect(ALL_PERMISSIONS).toHaveLength(27);
    expect(new Set(ALL_PERMISSIONS).size).toBe(27);

    const permissionValues = Object.values(PERMISSIONS);
    expect(permissionValues).toHaveLength(27);

    for (const code of permissionValues) {
      expect(ALL_PERMISSIONS).toContain(code);
    }
  });

  test("ALL_PERMISSIONS is sorted lexicographically", () => {
    const sorted = [...ALL_PERMISSIONS].sort((a, b) => a.localeCompare(b));
    expect(ALL_PERMISSIONS).toEqual(sorted);
  });
});

describe("CLINICAL_ROLES", () => {
  test("defines all 9 clinical roles", () => {
    expect(Object.values(CLINICAL_ROLES)).toHaveLength(9);
    expect(Object.values(CLINICAL_ROLES)).toEqual(
      expect.arrayContaining([
        "physician",
        "nurse",
        "reception",
        "scheduling_supervisor",
        "billing",
        "auditor",
        "security_admin",
        "patient_portal",
        "support",
      ])
    );
  });

  test("each role matrix entry has no duplicate permissions", () => {
    for (const role of Object.values(CLINICAL_ROLES)) {
      const permissions = ROLE_PERMISSION_MATRIX[role];
      expect(new Set(permissions).size).toBe(permissions.length);
    }
  });
});

describe("roleHasPermission", () => {
  test("physician can sign clinical documents", () => {
    expect(
      roleHasPermission(
        CLINICAL_ROLES.PHYSICIAN,
        PERMISSIONS.CLINICAL_DOCUMENTS_SIGN
      )
    ).toBe(true);
  });

  test("billing cannot read clinical records", () => {
    expect(
      roleHasPermission(
        CLINICAL_ROLES.BILLING,
        PERMISSIONS.CLINICAL_RECORDS_READ
      )
    ).toBe(false);
  });

  test("billing has attachments.read but not attachments.write or download", () => {
    expect(
      roleHasPermission(CLINICAL_ROLES.BILLING, PERMISSIONS.ATTACHMENTS_READ)
    ).toBe(true);
    expect(
      roleHasPermission(CLINICAL_ROLES.BILLING, PERMISSIONS.ATTACHMENTS_WRITE)
    ).toBe(false);
    expect(
      roleHasPermission(
        CLINICAL_ROLES.BILLING,
        PERMISSIONS.ATTACHMENTS_DOWNLOAD
      )
    ).toBe(false);
  });

  test("physician and nurse can write attachments", () => {
    expect(
      roleHasPermission(CLINICAL_ROLES.PHYSICIAN, PERMISSIONS.ATTACHMENTS_WRITE)
    ).toBe(true);
    expect(
      roleHasPermission(CLINICAL_ROLES.NURSE, PERMISSIONS.ATTACHMENTS_WRITE)
    ).toBe(true);
    expect(
      roleHasPermission(
        CLINICAL_ROLES.PATIENT_PORTAL,
        PERMISSIONS.ATTACHMENTS_WRITE
      )
    ).toBe(false);
  });

  test("patient_portal has documents read but not clinical_records", () => {
    expect(
      roleHasPermission(
        CLINICAL_ROLES.PATIENT_PORTAL,
        PERMISSIONS.CLINICAL_DOCUMENTS_READ
      )
    ).toBe(true);
    expect(
      roleHasPermission(
        CLINICAL_ROLES.PATIENT_PORTAL,
        PERMISSIONS.CLINICAL_RECORDS_READ
      )
    ).toBe(false);
  });

  test("getPermissionsForRole matches matrix", () => {
    expect(getPermissionsForRole(CLINICAL_ROLES.SUPPORT)).toEqual(
      ROLE_PERMISSION_MATRIX[CLINICAL_ROLES.SUPPORT]
    );
  });

  test("schedule roles flow: admission books, supervisor manages and overrides", () => {
    // Admisión: agenda y agendar, sin gestionar ni forzar.
    expect(
      roleHasPermission(CLINICAL_ROLES.RECEPTION, PERMISSIONS.SCHEDULING_READ)
    ).toBe(true);
    expect(
      roleHasPermission(CLINICAL_ROLES.RECEPTION, PERMISSIONS.SCHEDULING_MANAGE)
    ).toBe(false);
    expect(
      roleHasPermission(
        CLINICAL_ROLES.RECEPTION,
        PERMISSIONS.APPOINTMENTS_OVERRIDE
      )
    ).toBe(false);
    expect(
      roleHasPermission(CLINICAL_ROLES.RECEPTION, PERMISSIONS.ENCOUNTERS_WRITE)
    ).toBe(false);

    // Supervisor: todo lo de agenda + forzar movimientos.
    expect(
      roleHasPermission(
        CLINICAL_ROLES.SCHEDULING_SUPERVISOR,
        PERMISSIONS.SCHEDULING_MANAGE
      )
    ).toBe(true);
    expect(
      roleHasPermission(
        CLINICAL_ROLES.SCHEDULING_SUPERVISOR,
        PERMISSIONS.APPOINTMENTS_OVERRIDE
      )
    ).toBe(true);
    expect(
      roleHasPermission(
        CLINICAL_ROLES.SCHEDULING_SUPERVISOR,
        PERMISSIONS.PATIENTS_WRITE
      )
    ).toBe(true);

    // security_admin administra la plataforma, no fuerza citas clínicas.
    expect(
      roleHasPermission(
        CLINICAL_ROLES.SECURITY_ADMIN,
        PERMISSIONS.APPOINTMENTS_OVERRIDE
      )
    ).toBe(false);

    // Médicos pueden forzar el movimiento de sus citas.
    expect(
      roleHasPermission(
        CLINICAL_ROLES.PHYSICIAN,
        PERMISSIONS.APPOINTMENTS_OVERRIDE
      )
    ).toBe(true);
  });
});

describe("isClinicalRole / isPermission", () => {
  test("accept known codes", () => {
    expect(isClinicalRole("physician")).toBe(true);
    expect(isPermission("patients.read")).toBe(true);
  });

  test("reject unknown codes", () => {
    expect(isClinicalRole("unknown_role")).toBe(false);
    expect(isClinicalRole("")).toBe(false);
    expect(isPermission("patients.delete")).toBe(false);
    expect(isPermission("")).toBe(false);
  });
});

describe("roleHasPermissionCode", () => {
  test("returns true for valid role and permission strings", () => {
    expect(roleHasPermissionCode("auditor", PERMISSIONS.AUDIT_READ)).toBe(true);
  });

  test("returns false for unknown role or permission", () => {
    expect(roleHasPermissionCode("unknown", PERMISSIONS.AUDIT_READ)).toBe(
      false
    );
    expect(roleHasPermissionCode("auditor", "audit.delete")).toBe(false);
    expect(roleHasPermissionCode("unknown", "unknown")).toBe(false);
  });

  test("returns false when role lacks permission in matrix", () => {
    expect(
      roleHasPermissionCode("reception", PERMISSIONS.CLINICAL_DOCUMENTS_SIGN)
    ).toBe(false);
  });
});
