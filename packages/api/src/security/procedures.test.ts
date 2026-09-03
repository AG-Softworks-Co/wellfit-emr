import { describe, expect, test } from "bun:test";
import { PERMISSIONS } from "./permissions";
import {
  accessActionFromPermission,
  adminProcedure,
  anyPermissionProcedure,
  auditSuccessAfterHandler,
  auditSuccessAfterInput,
  denyPatientPortalOnly,
  encounterScopedProcedure,
  patientScopedProcedure,
  permissionProcedure,
  siteScopedProcedure,
} from "./procedures";

describe("security procedure builders", () => {
  test("exports permission, admin, and scoped procedure factories", () => {
    expect(typeof permissionProcedure).toBe("function");
    expect(typeof adminProcedure).toBe("function");
    expect(typeof anyPermissionProcedure).toBe("function");
    expect(typeof denyPatientPortalOnly).toBe("function");
    expect(typeof patientScopedProcedure).toBe("function");
    expect(typeof encounterScopedProcedure).toBe("function");
    expect(typeof siteScopedProcedure).toBe("function");
  });

  test("maps permission suffixes to access actions", () => {
    expect(accessActionFromPermission(PERMISSIONS.PATIENTS_READ)).toBe("read");
    expect(accessActionFromPermission(PERMISSIONS.PATIENTS_WRITE)).toBe(
      "write"
    );
    expect(
      accessActionFromPermission(PERMISSIONS.CLINICAL_DOCUMENTS_SIGN)
    ).toBe("sign");
    expect(accessActionFromPermission(PERMISSIONS.RIPS_EXPORT)).toBe("write");
  });

  test("permission and admin builders return chainable oRPC procedures", () => {
    expect(permissionProcedure(PERMISSIONS.AUDIT_READ).input).toBeDefined();
    expect(adminProcedure(PERMISSIONS.ADMIN_USERS_READ).input).toBeDefined();
    expect(
      anyPermissionProcedure([
        PERMISSIONS.PATIENTS_READ,
        PERMISSIONS.ADMIN_USERS_READ,
      ]).input
    ).toBeDefined();
  });

  test("exports post-handler audit middleware helpers", () => {
    expect(typeof auditSuccessAfterInput).toBe("function");
    expect(typeof auditSuccessAfterHandler).toBe("function");
  });

  test("scoped builders return middleware for use after .input()", () => {
    expect(
      typeof patientScopedProcedure(PERMISSIONS.PATIENTS_READ, () => "p1")
    ).toBe("function");
    expect(
      typeof encounterScopedProcedure(PERMISSIONS.ENCOUNTERS_READ, () => "e1")
    ).toBe("function");
    expect(
      typeof siteScopedProcedure(PERMISSIONS.ENCOUNTERS_WRITE, () => "s1")
    ).toBe("function");
  });
});
