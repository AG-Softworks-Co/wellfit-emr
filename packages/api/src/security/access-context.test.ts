import { describe, expect, test } from "bun:test";
import {
  actorHasPermission,
  buildActorAccessContext,
  hashIpAddress,
  isAssignmentActiveAt,
  parseImpersonationFromSession,
  permissionCodesForActiveRoles,
  resolveClientIpFromHeaders,
  resolveOrganizationIdFromSiteOrganizations,
  resolveSiteAccessScope,
  unionPermissionCodes,
} from "./access-context";
import { PERMISSIONS, roleHasPermissionCode } from "./permissions";

describe("isAssignmentActiveAt", () => {
  const at = new Date("2026-06-01T12:00:00.000Z");

  test("includes assignments that started and have no end", () => {
    expect(
      isAssignmentActiveAt(at, new Date("2026-01-01T00:00:00.000Z"), null)
    ).toBe(true);
  });

  test("includes assignments whose effectiveFrom equals at", () => {
    expect(isAssignmentActiveAt(at, at, null)).toBe(true);
  });

  test("excludes assignments that have not started yet", () => {
    expect(
      isAssignmentActiveAt(at, new Date("2026-07-01T00:00:00.000Z"), null)
    ).toBe(false);
  });

  test("excludes expired assignments when effectiveTo equals at", () => {
    expect(
      isAssignmentActiveAt(
        at,
        new Date("2026-01-01T00:00:00.000Z"),
        new Date("2026-06-01T12:00:00.000Z")
      )
    ).toBe(false);
  });

  test("excludes assignments when effectiveTo is one ms after at and reference is that instant", () => {
    const boundary = new Date("2026-06-01T12:00:00.001Z");
    expect(
      isAssignmentActiveAt(
        boundary,
        new Date("2026-01-01T00:00:00.000Z"),
        boundary
      )
    ).toBe(false);
  });

  test("includes assignments ending after the reference instant", () => {
    expect(
      isAssignmentActiveAt(
        at,
        new Date("2026-01-01T00:00:00.000Z"),
        new Date("2026-12-31T00:00:00.000Z")
      )
    ).toBe(true);
  });
});

describe("resolveSiteAccessScope", () => {
  test("null site_id yields organization-wide scope", () => {
    expect(
      resolveSiteAccessScope([
        { siteId: "site-a" },
        { siteId: null },
        { siteId: "site-b" },
      ])
    ).toEqual({ kind: "organization-wide" });
  });

  test("union specific site ids when all assignments are site-bound", () => {
    expect(
      resolveSiteAccessScope([
        { siteId: "site-b" },
        { siteId: "site-a" },
        { siteId: "site-b" },
      ])
    ).toEqual({ kind: "sites", siteIds: ["site-a", "site-b"] });
  });

  test("empty assignments yield sites scope with empty siteIds", () => {
    expect(resolveSiteAccessScope([])).toEqual({
      kind: "sites",
      siteIds: [],
    });
  });
});

describe("resolveOrganizationIdFromSiteOrganizations", () => {
  test("returns the sole organization when all sites agree", () => {
    expect(
      resolveOrganizationIdFromSiteOrganizations(["org-a", "org-a", "org-a"])
    ).toBe("org-a");
  });

  test("returns null when sites map to different organizations", () => {
    expect(
      resolveOrganizationIdFromSiteOrganizations(["org-a", "org-b"])
    ).toBeNull();
  });

  test("returns null when no organization ids are present", () => {
    expect(resolveOrganizationIdFromSiteOrganizations([])).toBeNull();
  });
});

describe("permissionCodesForActiveRoles", () => {
  const at = new Date("2026-06-01T12:00:00.000Z");

  test("drops permissions from expired role assignments", () => {
    const codes = permissionCodesForActiveRoles(
      at,
      [
        {
          roleId: "role-physician",
          roleCode: "physician",
          siteId: "site-1",
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: null,
        },
        {
          roleId: "role-billing",
          roleCode: "billing",
          siteId: "site-2",
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: new Date("2026-05-01T00:00:00.000Z"),
        },
      ],
      [
        { roleId: "role-physician", code: PERMISSIONS.PATIENTS_READ },
        { roleId: "role-billing", code: PERMISSIONS.IHCE_EXPORT },
      ]
    );

    expect(codes).toEqual([PERMISSIONS.PATIENTS_READ]);
  });
});

describe("resolveClientIpFromHeaders", () => {
  test("prefers the first X-Forwarded-For hop when trustProxy is enabled", () => {
    const headers = new Headers({
      "x-forwarded-for": "203.0.113.10, 198.51.100.4",
      "x-real-ip": "198.51.100.4",
    });

    expect(resolveClientIpFromHeaders(headers, { trustProxy: true })).toBe(
      "203.0.113.10"
    );
  });

  test("ignores client-supplied IP headers when trustProxy is disabled", () => {
    const headers = new Headers({
      "x-forwarded-for": "203.0.113.10",
      "x-real-ip": "198.51.100.4",
      "cf-connecting-ip": "203.0.113.30",
    });

    expect(resolveClientIpFromHeaders(headers)).toBeNull();
    expect(
      resolveClientIpFromHeaders(headers, { trustProxy: false })
    ).toBeNull();
  });

  test("falls back to x-real-ip then cf-connecting-ip when trustProxy is enabled", () => {
    expect(
      resolveClientIpFromHeaders(new Headers({ "x-real-ip": "203.0.113.20" }), {
        trustProxy: true,
      })
    ).toBe("203.0.113.20");

    expect(
      resolveClientIpFromHeaders(
        new Headers({ "cf-connecting-ip": "203.0.113.30" }),
        { trustProxy: true }
      )
    ).toBe("203.0.113.30");
  });
});

describe("unionPermissionCodes", () => {
  test("keeps only catalog permissions and deduplicates", () => {
    const granted = unionPermissionCodes([
      PERMISSIONS.PATIENTS_READ,
      PERMISSIONS.PATIENTS_READ,
      "patients.delete",
      PERMISSIONS.AUDIT_READ,
    ]);

    expect([...granted].sort()).toEqual([
      PERMISSIONS.AUDIT_READ,
      PERMISSIONS.PATIENTS_READ,
    ]);
  });
});

describe("hashIpAddress", () => {
  test("returns stable sha256 hex and never echoes raw ip", () => {
    const hashed = hashIpAddress("203.0.113.10");
    expect(hashed).toBe(
      "631f08140b24b7274d12df3c37a1a80ce5876dafd7007d772e0114fddf88b682"
    );
    expect(hashed).not.toContain("203.0.113.10");
  });

  test("returns null for empty input", () => {
    expect(hashIpAddress("   ")).toBeNull();
    expect(hashIpAddress(undefined)).toBeNull();
  });
});

describe("parseImpersonationFromSession", () => {
  test("detects Better Auth admin impersonation via session.impersonatedBy", () => {
    expect(
      parseImpersonationFromSession({
        user: { id: "target-user" },
        session: {
          id: "session-1",
          impersonatedBy: "support-user",
        },
      } as never)
    ).toEqual({
      isImpersonating: true,
      impersonatedByUserId: "support-user",
    });
  });

  test("returns false when impersonatedBy is absent", () => {
    expect(parseImpersonationFromSession(null)).toEqual({
      isImpersonating: false,
      impersonatedByUserId: null,
    });
  });
});

describe("buildActorAccessContext", () => {
  const at = new Date("2026-06-01T12:00:00.000Z");

  test("unions permissions only from active roles and drops expired billing grants", () => {
    const actor = buildActorAccessContext({
      at,
      userId: "user-1",
      assignments: [
        {
          roleId: "role-physician",
          roleCode: "physician",
          siteId: "site-1",
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: null,
        },
        {
          roleId: "role-billing",
          roleCode: "billing",
          siteId: "site-2",
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: new Date("2026-05-01T00:00:00.000Z"),
        },
      ],
      rolePermissions: [
        { roleId: "role-physician", code: PERMISSIONS.PATIENTS_READ },
        { roleId: "role-billing", code: PERMISSIONS.IHCE_EXPORT },
        { roleId: "role-physician", code: "unknown.permission" },
      ],
      organizationId: "org-1",
      practitionerId: "practitioner-1",
      isImpersonating: false,
      impersonatedByUserId: null,
      rawIp: "198.51.100.4",
      userAgent: "TestAgent/1.0",
      accessChannel: "orpc",
    });

    expect(actor.clinicalRoleCodes).toEqual(["physician"]);
    expect(actor.permissions.has(PERMISSIONS.PATIENTS_READ)).toBe(true);
    expect(actor.permissions.has(PERMISSIONS.IHCE_EXPORT)).toBe(false);
    expect(actor.permissions.has("unknown.permission")).toBe(false);
    expect(actor.siteScope).toEqual({ kind: "sites", siteIds: ["site-1"] });
    expect(actor.hashedIp).toBe(hashIpAddress("198.51.100.4"));
    expect(actor.userAgent).toBe("TestAgent/1.0");
  });

  test("empty assignments yield sites scope with empty siteIds", () => {
    const actor = buildActorAccessContext({
      at,
      userId: "user-empty",
      assignments: [],
      rolePermissions: [],
      organizationId: null,
      practitionerId: null,
      isImpersonating: false,
      impersonatedByUserId: null,
      rawIp: null,
      userAgent: null,
      accessChannel: "orpc",
    });

    expect(actor.clinicalRoleCodes).toEqual([]);
    expect(actor.siteScope).toEqual({ kind: "sites", siteIds: [] });
    expect(actor.permissions.size).toBe(0);
  });

  test("actorHasPermission aligns with roleHasPermissionCode for matrix roles", () => {
    const actor = buildActorAccessContext({
      at,
      userId: "user-2",
      assignments: [
        {
          roleId: "role-reception",
          roleCode: "reception",
          siteId: null,
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: null,
        },
      ],
      rolePermissions: [
        { roleId: "role-reception", code: PERMISSIONS.ENCOUNTERS_WRITE },
      ],
      organizationId: null,
      practitionerId: null,
      isImpersonating: false,
      impersonatedByUserId: null,
      rawIp: null,
      userAgent: null,
      accessChannel: "ai-chat",
    });

    expect(actorHasPermission(actor, PERMISSIONS.CLINICAL_DOCUMENTS_SIGN)).toBe(
      false
    );
    expect(
      roleHasPermissionCode("reception", PERMISSIONS.CLINICAL_DOCUMENTS_SIGN)
    ).toBe(false);
    expect(actorHasPermission(actor, PERMISSIONS.ENCOUNTERS_WRITE)).toBe(true);
    expect(actor.siteScope).toEqual({ kind: "organization-wide" });
    expect(actor.accessChannel).toBe("ai-chat");
  });
});
