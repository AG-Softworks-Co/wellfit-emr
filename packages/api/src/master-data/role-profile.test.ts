import { describe, expect, test } from "bun:test";

import { CLINICAL_ROLES } from "../security/permissions";
import {
  ADMISSION_UX_PROFILE_ID,
  CLINICAL_UX_PROFILE_ID,
  EXECUTIVO_CITAS_ROLE_ID,
  getAuthRoleById,
  getDemoUserByEmail,
  getDemoUserByPlatformRoleCode,
  getUxProfileById,
  listAuthRoles,
  listDemoUsers,
  listRoleCapabilityRules,
  listRoleGaps,
  listUxProfiles,
  loadRoleProfileCatalog,
  parseAuthRolesDoc,
  parseDemoUsersDoc,
  resetRoleProfileCatalogCache,
  validateRoleProfileCatalog,
} from "./role-profile";

const INVALID_CATALOG = /Invalid master-data catalog/;

describe("role-profile master-data catalog", () => {
  test("loads with unique IDs and valid cross-references", () => {
    resetRoleProfileCatalogCache();
    expect(validateRoleProfileCatalog()).toEqual([]);
    expect(new Set(listAuthRoles().map((r) => r.role_id)).size).toBe(
      listAuthRoles().length
    );
  });

  test("EXECUTIVO_CITAS maps to reception platform code and ADMISSION profile", () => {
    const role = getAuthRoleById(EXECUTIVO_CITAS_ROLE_ID);
    expect(role?.display_name).toBe("Ejecutivo de citas");
    expect(role?.platform_role_code).toBe(CLINICAL_ROLES.RECEPTION);
    expect(role?.ux_profile_ids).toContain(ADMISSION_UX_PROFILE_ID);
    expect(getUxProfileById(ADMISSION_UX_PROFILE_ID)?.navigation_scope).toBe(
      "frontdesk"
    );
  });

  test("clinical roles share CLINICAL ux profile without collapsing auth", () => {
    const physician = getAuthRoleById("PHYSICIAN");
    const nurse = getAuthRoleById("NURSE");
    const psychologist = getAuthRoleById("PSYCHOLOGIST");
    expect(physician?.ux_profile_ids).toContain(CLINICAL_UX_PROFILE_ID);
    expect(nurse?.ux_profile_ids).toContain(CLINICAL_UX_PROFILE_ID);
    expect(psychologist?.ux_profile_ids).toContain(CLINICAL_UX_PROFILE_ID);
    expect(physician?.platform_role_code).toBe(CLINICAL_ROLES.PHYSICIAN);
    expect(nurse?.platform_role_code).toBe(CLINICAL_ROLES.NURSE);
    expect(psychologist?.platform_role_code).toBeNull();
  });

  test("demo users map to platform roles and catalog auth roles", () => {
    const reception = getDemoUserByEmail("reception@ibt-his.local");
    expect(reception?.auth_role_ids).toEqual([EXECUTIVO_CITAS_ROLE_ID]);
    expect(reception?.login_label).toBe("Admisión");
    expect(getDemoUserByPlatformRoleCode("reception")?.email).toBe(
      "reception@ibt-his.local"
    );
    expect(listDemoUsers().length).toBeGreaterThanOrEqual(10);
  });

  test("EXECUTIVO_CITAS capability matrix blocks clinical_record", () => {
    const rule = listRoleCapabilityRules().find(
      (r) => r.role_id === EXECUTIVO_CITAS_ROLE_ID
    );
    expect(rule).toBeDefined();
    const clinical = rule?.capabilities.find(
      (c) => c.capability === "clinical_record"
    );
    expect(clinical?.decision).toBe("DENY");
    const create = rule?.capabilities.find(
      (c) => c.capability === "appointment.create"
    );
    expect(create?.decision).toBe("ALLOW");
  });

  test("role gaps include EXECUTIVO_CITAS split question", () => {
    const gaps = listRoleGaps();
    expect(gaps.some((g) => g.role_gap_id === "ROLE-GAP-005")).toBe(true);
  });

  test("ux profiles count meets minimum admission/clinical/admin set", () => {
    const ids = listUxProfiles().map((p) => p.profile_id);
    for (const required of [
      "ADMISSION",
      "CLINICAL",
      "ADMIN",
      "SECURITY",
      "BILLING",
      "PATIENT",
    ]) {
      expect(ids).toContain(required);
    }
  });

  test("rejects a platform_role_code that is not a clinical role", () => {
    const yaml = `
version: v0
auth_roles:
  - role_id: GHOST
    canonical_name: Ghost
    display_name: Ghost
    platform_role_code: not_a_real_role
    legacy_aliases: []
    status: active
    scope: org
`;
    expect(() => parseAuthRolesDoc(yaml)).toThrow(INVALID_CATALOG);
  });

  test("rejects a demo user with a malformed email", () => {
    const yaml = `
version: v0
demo_users:
  - demo_user_id: D1
    email: not-an-email
    login_label: X
    auth_role_ids: [EXECUTIVO_CITAS]
    ux_profile_id: ADMISSION
    facility_scope: HGK
`;
    expect(() => parseDemoUsersDoc(yaml)).toThrow(INVALID_CATALOG);
  });

  test("real catalog loads without referential errors", () => {
    resetRoleProfileCatalogCache();
    expect(() => loadRoleProfileCatalog()).not.toThrow();
    expect(validateRoleProfileCatalog()).toEqual([]);
  });
});
