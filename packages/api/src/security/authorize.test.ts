import { describe, expect, mock, spyOn, test } from "bun:test";
import { ORPCError } from "@orpc/server";

import type { Context } from "../context";
import {
  createAuditChainSelect,
  createPatientAccessDb,
  createPatientLookupDb,
  mockPatientCareSiteLinks,
} from "../test-utils";
import * as accessContext from "./access-context";
import { buildActorAccessContext } from "./access-context";
import {
  actorCanAccessSite,
  actorFromRoleMatrix,
  enforceAnyPermission,
  enforcePermission,
  enforceSiteAccess,
  isAdminPermission,
  isPhiReadPermission,
  patientChainPermissionForAction,
  permissionForResourceAction,
  requirePatientAccess,
  requirePatientListScope,
  requirePatientOrEncounterListScope,
  requireSiteOrPatientListScope,
} from "./authorize";
import { patientMatchesActorHorizontalScope } from "./patient-horizontal-scope";
import { CLINICAL_ROLES, PERMISSIONS } from "./permissions";

function expectForbidden(fn: () => void): void {
  try {
    fn();
    throw new Error("Expected FORBIDDEN");
  } catch (error) {
    expect(error).toBeInstanceOf(ORPCError);
    expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    expect((error as ORPCError<"FORBIDDEN", unknown>).message).toBe(
      "Access denied."
    );
  }
}

async function expectForbiddenAsync(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
    throw new Error("Expected FORBIDDEN");
  } catch (error) {
    expect(error).toBeInstanceOf(ORPCError);
    expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    expect((error as ORPCError<"FORBIDDEN", unknown>).message).toBe(
      "Access denied."
    );
  }
}

function createContextWithSession(db: Context["db"]): Context {
  return {
    auth: { api: {} },
    db,
    headers: new Headers(),
    session: {
      user: {
        id: "test-user",
        email: "test@example.com",
        name: "Test User",
      },
    },
  } as unknown as Context;
}

function createAuthorizeEnforceContext(): Context {
  const returning = mock(async () => []);
  const values = mock(() => ({ returning }));
  const insert = mock(() => ({ values }));
  const select = mock(() => createAuditChainSelect());
  return {
    accessChannel: "orpc",
    auth: { api: {} },
    db: { insert, select },
    headers: new Headers(),
    session: {
      user: {
        id: "test-user",
        email: "test@example.com",
        name: "Test User",
      },
    },
  } as unknown as Context;
}

const enforceContext = createAuthorizeEnforceContext();

describe("permission mapping", () => {
  test("maps read and write to resource-scoped permissions", () => {
    expect(permissionForResourceAction("patients", "read")).toBe(
      PERMISSIONS.PATIENTS_READ
    );
    expect(permissionForResourceAction("encounters", "write")).toBe(
      PERMISSIONS.ENCOUNTERS_WRITE
    );
    expect(patientChainPermissionForAction("sign")).toBe(
      PERMISSIONS.PATIENTS_READ
    );
    expect(permissionForResourceAction("encounters", "sign")).toBe(
      PERMISSIONS.CLINICAL_DOCUMENTS_SIGN
    );
  });

  test("identifies PHI read permissions", () => {
    expect(isPhiReadPermission(PERMISSIONS.PATIENTS_READ)).toBe(true);
    expect(isPhiReadPermission(PERMISSIONS.CLINICAL_RECORDS_READ)).toBe(true);
    expect(isPhiReadPermission(PERMISSIONS.BILLING_READ)).toBe(false);
    expect(isPhiReadPermission("unknown.read")).toBe(false);
  });

  test("identifies admin permissions", () => {
    expect(isAdminPermission(PERMISSIONS.ADMIN_USERS_READ)).toBe(true);
    expect(isAdminPermission(PERMISSIONS.PATIENTS_READ)).toBe(false);
  });
});

describe("enforcePermission — physician vs reception vs no roles", () => {
  const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN);
  const reception = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION);
  const securityAdmin = actorFromRoleMatrix(CLINICAL_ROLES.SECURITY_ADMIN);

  const at = new Date("2026-06-01T12:00:00.000Z");
  const noRoles = buildActorAccessContext({
    at,
    userId: "user-no-roles",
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

  test("physician can read clinical records", () => {
    expect(() =>
      enforcePermission(
        enforceContext,
        physician,
        PERMISSIONS.CLINICAL_RECORDS_READ
      )
    ).not.toThrow();
  });

  test("reception cannot read clinical records", () => {
    expectForbidden(() =>
      enforcePermission(
        enforceContext,
        reception,
        PERMISSIONS.CLINICAL_RECORDS_READ
      )
    );
  });

  test("reception can read patients", () => {
    expect(() =>
      enforcePermission(enforceContext, reception, PERMISSIONS.PATIENTS_READ)
    ).not.toThrow();
  });

  test("billing cannot read clinical records", () => {
    const billing = actorFromRoleMatrix(CLINICAL_ROLES.BILLING);
    expectForbidden(() =>
      enforcePermission(
        enforceContext,
        billing,
        PERMISSIONS.CLINICAL_RECORDS_READ
      )
    );
  });

  test("reception (Admisión) can write patients but not encounters", () => {
    expect(() =>
      enforcePermission(enforceContext, reception, PERMISSIONS.PATIENTS_WRITE)
    ).not.toThrow();
    expectForbidden(() =>
      enforcePermission(enforceContext, reception, PERMISSIONS.ENCOUNTERS_WRITE)
    );
  });

  test("authenticated user without clinical roles cannot read PHI", () => {
    expectForbidden(() =>
      enforcePermission(enforceContext, noRoles, PERMISSIONS.PATIENTS_READ)
    );
  });

  test("PHI read blocked without clinical roles even when permission set is non-empty", () => {
    const tamperedActor = {
      ...noRoles,
      permissions: new Set([PERMISSIONS.PATIENTS_READ]),
    };
    expectForbidden(() =>
      enforcePermission(
        enforceContext,
        tamperedActor,
        PERMISSIONS.PATIENTS_READ
      )
    );
  });

  test("non-PHI admin permission allowed without clinical role codes when granted", () => {
    expect(() =>
      enforcePermission(
        enforceContext,
        securityAdmin,
        PERMISSIONS.ADMIN_USERS_READ
      )
    ).not.toThrow();
  });

  test("physician can sign clinical documents", () => {
    expect(() =>
      enforcePermission(
        enforceContext,
        physician,
        PERMISSIONS.CLINICAL_DOCUMENTS_SIGN
      )
    ).not.toThrow();
  });

  test("reception cannot sign clinical documents", () => {
    expectForbidden(() =>
      enforcePermission(
        enforceContext,
        reception,
        PERMISSIONS.CLINICAL_DOCUMENTS_SIGN
      )
    );
  });

  test("patient sign action requires clinical_documents.sign at enforce layer", () => {
    expect(() =>
      enforcePermission(
        enforceContext,
        physician,
        PERMISSIONS.CLINICAL_DOCUMENTS_SIGN
      )
    ).not.toThrow();
    expect(() =>
      enforcePermission(
        enforceContext,
        physician,
        patientChainPermissionForAction("sign")
      )
    ).not.toThrow();
    expectForbidden(() =>
      enforcePermission(
        enforceContext,
        reception,
        PERMISSIONS.CLINICAL_DOCUMENTS_SIGN
      )
    );
  });

  test("unknown permission code is denied", () => {
    expectForbidden(() =>
      enforcePermission(enforceContext, physician, "patients.delete")
    );
  });
});

describe("enforceAnyPermission", () => {
  test("allows when any listed permission is granted", () => {
    const billing = actorFromRoleMatrix(CLINICAL_ROLES.BILLING);
    const granted = enforceAnyPermission(enforceContext, billing, [
      PERMISSIONS.CLINICAL_RECORDS_READ,
      PERMISSIONS.RIPS_READ,
    ]);
    expect(granted).toBe(PERMISSIONS.RIPS_READ);
  });

  test("denies when none match", () => {
    const reception = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION);
    expectForbidden(() =>
      enforceAnyPermission(enforceContext, reception, [
        PERMISSIONS.RIPS_EXPORT,
        PERMISSIONS.CLINICAL_DOCUMENTS_SIGN,
      ])
    );
  });

  test("applies PHI policy to the granted permission", () => {
    const at = new Date("2026-06-01T12:00:00.000Z");
    const noRoles = buildActorAccessContext({
      at,
      userId: "user-no-roles",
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
    const actor = {
      ...noRoles,
      permissions: new Set([
        PERMISSIONS.PATIENTS_READ,
        PERMISSIONS.ADMIN_USERS_READ,
      ]),
    };

    expect(() =>
      enforceAnyPermission(enforceContext, actor, [
        PERMISSIONS.ADMIN_USERS_READ,
        PERMISSIONS.PATIENTS_READ,
      ])
    ).not.toThrow();

    expectForbidden(() =>
      enforceAnyPermission(enforceContext, actor, [PERMISSIONS.PATIENTS_READ])
    );
  });
});

describe("site access", () => {
  test("organization-wide scope allows only sites in the actor organization", () => {
    const actor = {
      ...actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
        siteId: null,
      }),
      organizationId: "org-a",
    };
    expect(actorCanAccessSite(actor, "site-a", "org-a")).toBe(true);
    expect(actorCanAccessSite(actor, "site-b", "org-b")).toBe(false);
    expect(actorCanAccessSite(actor, "site-unknown")).toBe(false);
    expect(() =>
      enforceSiteAccess(
        enforceContext,
        actor,
        "site-a",
        PERMISSIONS.ENCOUNTERS_READ,
        "org-a"
      )
    ).not.toThrow();
    expectForbidden(() =>
      enforceSiteAccess(
        enforceContext,
        actor,
        "site-b",
        PERMISSIONS.ENCOUNTERS_READ,
        "org-b"
      )
    );
  });

  test("site-bound scope allows only assigned sites", () => {
    const actor = actorFromRoleMatrix(CLINICAL_ROLES.NURSE, {
      siteId: "site-a",
    });
    expect(actorCanAccessSite(actor, "site-a")).toBe(true);
    expect(actorCanAccessSite(actor, "site-b")).toBe(false);
    expectForbidden(() =>
      enforceSiteAccess(
        enforceContext,
        actor,
        "site-b",
        PERMISSIONS.ENCOUNTERS_READ
      )
    );
  });

  test("empty site list denies all sites", () => {
    const at = new Date("2026-06-01T12:00:00.000Z");
    const actor = buildActorAccessContext({
      at,
      userId: "user-empty-sites",
      assignments: [
        {
          roleId: "role-reception",
          roleCode: "reception",
          siteId: "site-orphan",
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: new Date("2026-05-01T00:00:00.000Z"),
        },
      ],
      rolePermissions: [],
      organizationId: null,
      practitionerId: null,
      isImpersonating: false,
      impersonatedByUserId: null,
      rawIp: null,
      userAgent: null,
      accessChannel: "orpc",
    });

    expect(actor.siteScope).toEqual({ kind: "sites", siteIds: [] });
    expectForbidden(() =>
      enforceSiteAccess(
        enforceContext,
        actor,
        "site-orphan",
        PERMISSIONS.ENCOUNTERS_READ
      )
    );
  });
});

describe("requirePatientAccess — horizontal scope (BOLA)", () => {
  test("site-bound user cannot read patient linked only to another site", async () => {
    const nurse = actorFromRoleMatrix(CLINICAL_ROLES.NURSE, {
      siteId: "site-a",
      userId: "nurse-site-a",
    });
    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(nurse);
    const careSpy = mockPatientCareSiteLinks([
      { siteId: "site-b", organizationId: "org-1" },
    ]);

    await expectForbiddenAsync(() =>
      requirePatientAccess(
        createContextWithSession(
          createPatientAccessDb({ patientId: "patient-b", exists: true })
        ),
        "patient-b",
        "read"
      )
    );

    getActorSpy.mockRestore();
    careSpy.mockRestore();
  });

  test("site-bound user can read patient with care at assigned site", async () => {
    const nurse = actorFromRoleMatrix(CLINICAL_ROLES.NURSE, {
      siteId: "site-a",
      userId: "nurse-site-a",
    });
    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(nurse);
    const careSpy = mockPatientCareSiteLinks([
      { siteId: "site-a", organizationId: "org-1" },
      { siteId: "site-b", organizationId: "org-1" },
    ]);

    const actor = await requirePatientAccess(
      createContextWithSession(
        createPatientAccessDb({ patientId: "patient-1", exists: true })
      ),
      "patient-1",
      "read"
    );

    expect(actor).toBe(nurse);
    getActorSpy.mockRestore();
    careSpy.mockRestore();
  });

  test("site-bound receptionist reaches a brand-new patient for the first appointment (lote 5.2)", async () => {
    // Círculo "sin vínculo no hay primera cita": el vínculo con la sede nace
    // de la primera cita/atención, así que exigirlo antes bloqueaba agendar al
    // paciente recién registrado para todo rol ligado a una sede (el montaje
    // normal de una IPS). Un paciente sin citas ni atenciones no tiene
    // información clínica en ninguna sede: alcanzable no es enumerable.
    const reception = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION, {
      siteId: "site-a",
      userId: "reception-site-a",
    });
    expect(patientMatchesActorHorizontalScope(reception, [])).toBe(true);

    // El portal del paciente sigue sin alcance hasta el vínculo titular.
    const portal = actorFromRoleMatrix(CLINICAL_ROLES.PATIENT_PORTAL, {
      userId: "portal-user",
    });
    expect(patientMatchesActorHorizontalScope(portal, [])).toBe(false);

    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(reception);
    const careSpy = mockPatientCareSiteLinks([]);

    const actor = await requirePatientAccess(
      createContextWithSession(
        createPatientAccessDb({ patientId: "patient-new", exists: true })
      ),
      "patient-new",
      "write"
    );
    expect(actor).toBe(reception);

    getActorSpy.mockRestore();
    careSpy.mockRestore();
  });

  test("site-bound actor with empty site list cannot reach even a linkless patient (fail-closed)", async () => {
    const emptyScopeActor = {
      ...actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION, {
        siteId: "site-a",
        userId: "reception-empty-scope",
      }),
      siteScope: { kind: "sites" as const, siteIds: [] as string[] },
    };
    expect(patientMatchesActorHorizontalScope(emptyScopeActor, [])).toBe(false);

    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(emptyScopeActor);
    const careSpy = mockPatientCareSiteLinks([]);

    await expectForbiddenAsync(() =>
      requirePatientAccess(
        createContextWithSession(
          createPatientAccessDb({ patientId: "patient-new", exists: true })
        ),
        "patient-new",
        "read"
      )
    );

    getActorSpy.mockRestore();
    careSpy.mockRestore();
  });

  test("patient_portal role is denied until titular binding exists", async () => {
    const portal = actorFromRoleMatrix(CLINICAL_ROLES.PATIENT_PORTAL, {
      userId: "portal-user",
    });
    expect(
      patientMatchesActorHorizontalScope(portal, [
        { siteId: "site-a", organizationId: "org-1" },
      ])
    ).toBe(false);

    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(portal);
    const careSpy = mockPatientCareSiteLinks([
      { siteId: "site-a", organizationId: "org-1" },
    ]);

    await expectForbiddenAsync(() =>
      requirePatientAccess(
        createContextWithSession(
          createPatientAccessDb({ patientId: "patient-1", exists: true })
        ),
        "patient-1",
        "read"
      )
    );

    getActorSpy.mockRestore();
    careSpy.mockRestore();
  });
});

describe("requirePatientListScope", () => {
  test("org-wide actor without organizationId requires siteId", async () => {
    const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
      siteId: null,
      userId: "physician-no-org",
    });
    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(physician);

    try {
      await requirePatientListScope(
        createContextWithSession(createPatientLookupDb("p", true)),
        {}
      );
      throw new Error("Expected BAD_REQUEST");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    } finally {
      getActorSpy.mockRestore();
    }
  });

  test("site-bound actor with empty site list requires siteId", async () => {
    const actor = {
      ...actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION, {
        siteId: "site-a",
        userId: "reception-empty-scope",
      }),
      siteScope: { kind: "sites" as const, siteIds: [] },
    };
    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(actor);

    try {
      await requirePatientListScope(
        createContextWithSession(createPatientLookupDb("p", true)),
        {}
      );
      throw new Error("Expected BAD_REQUEST");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    } finally {
      getActorSpy.mockRestore();
    }
  });
});

describe("requirePatientAccess — sign", () => {
  test("allows physician when patient exists", async () => {
    const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN);
    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(physician);
    const careSpy = mockPatientCareSiteLinks([]);

    const actor = await requirePatientAccess(
      createContextWithSession(createPatientLookupDb("patient-1", true)),
      "patient-1",
      "sign"
    );

    expect(actor).toBe(physician);
    getActorSpy.mockRestore();
    careSpy.mockRestore();
  });

  test("denies reception without clinical_documents.sign", async () => {
    const reception = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION);
    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(reception);
    const careSpy = mockPatientCareSiteLinks([]);

    await expectForbiddenAsync(() =>
      requirePatientAccess(
        createContextWithSession(createPatientLookupDb("patient-1", true)),
        "patient-1",
        "sign"
      )
    );

    getActorSpy.mockRestore();
    careSpy.mockRestore();
  });

  test("returns NOT_FOUND when patient does not exist", async () => {
    const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN);
    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(physician);
    const careSpy = mockPatientCareSiteLinks([]);

    try {
      await requirePatientAccess(
        createContextWithSession(createPatientLookupDb("missing", false)),
        "missing",
        "sign"
      );
      throw new Error("Expected NOT_FOUND");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe("NOT_FOUND");
    } finally {
      getActorSpy.mockRestore();
      careSpy.mockRestore();
    }
  });
});

describe("PHI list scope helpers", () => {
  test("requirePatientOrEncounterListScope rejects unscoped lists", async () => {
    const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN);
    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(physician);

    try {
      await requirePatientOrEncounterListScope(
        createContextWithSession(createPatientLookupDb("patient-1", true)),
        {}
      );
      throw new Error("Expected BAD_REQUEST");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    } finally {
      getActorSpy.mockRestore();
    }
  });

  test("requireSiteOrPatientListScope rejects unscoped encounter lists", async () => {
    const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN);
    const getActorSpy = spyOn(
      accessContext,
      "getActorAccessContext"
    ).mockResolvedValue(physician);

    try {
      await requireSiteOrPatientListScope(
        createContextWithSession(createPatientLookupDb("patient-1", true)),
        {}
      );
      throw new Error("Expected BAD_REQUEST");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    } finally {
      getActorSpy.mockRestore();
    }
  });
});
