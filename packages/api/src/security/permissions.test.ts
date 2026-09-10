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
  test("ALL_PERMISSIONS has 29 entries covering every PERMISSIONS value", () => {
    // 29 desde que prescribir dejo de ir montado sobre `clinical_records.write`
    // y paso a tener permiso propio, `prescriptions.write`.
    expect(ALL_PERMISSIONS).toHaveLength(29);
    expect(new Set(ALL_PERMISSIONS).size).toBe(29);

    const permissionValues = Object.values(PERMISSIONS);
    expect(permissionValues).toHaveLength(29);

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
  test("defines all 14 clinical roles", () => {
    expect(Object.values(CLINICAL_ROLES)).toHaveLength(14);
    expect(Object.values(CLINICAL_ROLES)).toEqual(
      expect.arrayContaining([
        "physician",
        "nurse",
        "reception",
        "scheduling_admin",
        "billing",
        "auditor",
        "security_admin",
        "patient_portal",
        "support",
        "pharmacy",
        // Los cuatro que cierran GAP-ROL-001: hasta ahora una psicologa
        // llevaba `physician` porque no habia donde ponerla.
        "psychology",
        "nutrition",
        "laboratory",
        "imaging",
      ])
    );
  });

  /**
   * Prescribir es de quien prescribe.
   *
   * Esta prueba existe porque el defecto que arreglo era invisible: mientras
   * prescribir fue sobre `clinical_records.write`, cualquier rol que documente
   * el expediente podia ordenar un farmaco, y nadie lo habia decidido. Si
   * alguien vuelve a conceder `prescriptions.write` a un rol que no prescribe,
   * esto lo dice en voz alta.
   */
  test("solo el medico prescribe", () => {
    const prescribers = Object.values(CLINICAL_ROLES).filter((role) =>
      ROLE_PERMISSION_MATRIX[role].includes("prescriptions.write")
    );
    expect(prescribers).toEqual(["physician"]);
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

  /**
   * La barrera que no existía: dispensar lo protegía `clinical_records.write`,
   * que tienen médico y enfermería, así que **quien prescribía podía
   * dispensar**. Separar la orden de la entrega es el sentido del rol.
   */
  test("solo farmacia dispensa: ni el médico ni enfermería", () => {
    expect(
      roleHasPermission(CLINICAL_ROLES.PHARMACY, PERMISSIONS.PHARMACY_DISPENSE)
    ).toBe(true);
    expect(
      roleHasPermission(CLINICAL_ROLES.PHYSICIAN, PERMISSIONS.PHARMACY_DISPENSE)
    ).toBe(false);
    expect(
      roleHasPermission(CLINICAL_ROLES.NURSE, PERMISSIONS.PHARMACY_DISPENSE)
    ).toBe(false);
  });

  /**
   * Farmacia ve para poder frenar —la receta y las alergias—, no para
   * documentar: sin escritura clínica no corrige el expediente de nadie.
   */
  test("farmacia lee lo clínico pero no lo escribe", () => {
    expect(
      roleHasPermission(
        CLINICAL_ROLES.PHARMACY,
        PERMISSIONS.CLINICAL_RECORDS_READ
      )
    ).toBe(true);
    expect(
      roleHasPermission(
        CLINICAL_ROLES.PHARMACY,
        PERMISSIONS.CLINICAL_RECORDS_WRITE
      )
    ).toBe(false);
    expect(
      roleHasPermission(CLINICAL_ROLES.PHARMACY, PERMISSIONS.ENCOUNTERS_WRITE)
    ).toBe(false);
    expect(
      roleHasPermission(CLINICAL_ROLES.PHARMACY, PERMISSIONS.PATIENTS_WRITE)
    ).toBe(false);
    expect(
      roleHasPermission(
        CLINICAL_ROLES.PHARMACY,
        PERMISSIONS.CLINICAL_DOCUMENTS_READ
      )
    ).toBe(false);
  });

  test("getPermissionsForRole matches matrix", () => {
    expect(getPermissionsForRole(CLINICAL_ROLES.SUPPORT)).toEqual(
      ROLE_PERMISSION_MATRIX[CLINICAL_ROLES.SUPPORT]
    );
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
