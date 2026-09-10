import { beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { ORPCError } from "@orpc/server";

import type { Context } from "../../context";
import {
  createAuditChainSelect,
  createAuditInsertCapture,
  flushAsyncAuditWork,
} from "../../test-utils";
import { buildActorAccessContext } from "../access-context";
import * as audit from "../audit";
import {
  actorFromRoleMatrix,
  enforcePermission,
  requirePatientAccess,
} from "../authorize";
import { requireMfaForPrivilegedAction } from "../mfa-policy";
import * as patientHorizontalScope from "../patient-horizontal-scope";
import { CLINICAL_ROLES, PERMISSIONS } from "../permissions";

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

function createAuditDb(returningRow: unknown = { id: 1 }) {
  const { captured, insert } = createAuditInsertCapture(returningRow);
  const select = mock(() => createAuditChainSelect());
  return {
    db: { insert, select } as unknown as Context["db"],
    getCapturedValues: () => captured.at(-1),
  };
}

async function flushAsyncAudit(): Promise<void> {
  for (let tick = 0; tick < 3; tick++) {
    await flushAsyncAuditWork();
  }
}

function createAuthorizeContext(
  db: Context["db"],
  sessionUserId: string
): Context {
  return {
    accessChannel: "orpc",
    auth: { api: {} },
    db,
    headers: new Headers(),
    session: {
      user: {
        id: sessionUserId,
        email: "test@ibt-his.local",
        name: "Test User",
      },
    },
  } as unknown as Context;
}

function createPatientLookupDb(
  patientId: string,
  exists = true
): Context["db"] {
  const limit = mock(async () => (exists ? [{ id: patientId }] : []));
  const where = mock(() => ({ limit }));
  const orderBy = mock(() => ({ limit }));
  const from = mock(() => ({ where, orderBy }));
  const select = mock((projection?: unknown) => {
    if (
      projection &&
      typeof projection === "object" &&
      "chainHash" in projection &&
      "seq" in projection
    ) {
      return createAuditChainSelect();
    }
    return { from };
  });
  const returning = mock(async () => [{ id: 1 }]);
  const values = mock(() => ({ returning }));
  const insert = mock(() => ({ values }));
  return { insert, select } as unknown as Context["db"];
}

const at = new Date("2026-06-01T12:00:00.000Z");

function actorWithoutClinicalRoles(userId: string) {
  return buildActorAccessContext({
    accessChannel: "orpc",
    at,
    assignments: [],
    impersonatedByUserId: null,
    isImpersonating: false,
    organizationId: null,
    practitionerId: null,
    rawIp: null,
    rolePermissions: [],
    userAgent: null,
    userId,
  });
}

describe("authorization integration", () => {
  beforeEach(() => {
    mock.restore();
  });

  test("user without clinical role cannot read PHI (requirePatientAccess gate)", async () => {
    const patientId = "patient-phi-gate";
    const userId = "user-no-clinical-roles";
    const db = createPatientLookupDb(patientId);
    const context = {
      accessChannel: "orpc",
      auth: { api: {} },
      actor: actorWithoutClinicalRoles(userId),
      db,
      headers: new Headers(),
      session: {
        user: {
          email: "no-roles@ibt-his.local",
          id: userId,
          name: "No Roles User",
        },
      },
    } as unknown as Context;

    await expectForbiddenAsync(() =>
      requirePatientAccess(context, patientId, "read")
    );
  });

  test("reception cannot clinical_records.read", () => {
    const { db } = createAuditDb();
    const reception = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION, {
      userId: "reception-user",
    });
    const context = createAuthorizeContext(db, "reception-user");

    expectForbidden(() =>
      enforcePermission(context, reception, PERMISSIONS.CLINICAL_RECORDS_READ, {
        patientId: "patient-1",
        entityType: "patient",
        entityId: "patient-1",
      })
    );
  });

  test("billing can billing.read but not clinical_documents.read", () => {
    const { db } = createAuditDb();
    const billing = actorFromRoleMatrix(CLINICAL_ROLES.BILLING, {
      userId: "billing-user",
    });
    const context = createAuthorizeContext(db, "billing-user");

    expect(() =>
      enforcePermission(context, billing, PERMISSIONS.BILLING_READ)
    ).not.toThrow();

    expectForbidden(() =>
      enforcePermission(context, billing, PERMISSIONS.CLINICAL_DOCUMENTS_READ, {
        patientId: "patient-1",
        entityType: "patient",
        entityId: "patient-1",
      })
    );
  });

  test("role matrix blocks billing from clinical_documents while physician is granted", () => {
    const { db } = createAuditDb();
    const context = createAuthorizeContext(db, "physician-user");
    const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
      userId: "physician-user",
    });
    const billing = actorFromRoleMatrix(CLINICAL_ROLES.BILLING, {
      userId: "billing-user",
    });
    const patientScope = {
      patientId: "patient-b",
      entityType: "patient",
      entityId: "patient-b",
    };

    expect(() =>
      enforcePermission(
        context,
        physician,
        PERMISSIONS.CLINICAL_DOCUMENTS_READ,
        patientScope
      )
    ).not.toThrow();

    expectForbidden(() =>
      enforcePermission(
        context,
        billing,
        PERMISSIONS.CLINICAL_DOCUMENTS_READ,
        patientScope
      )
    );
  });

  test("denied authorization audit uses session userId", async () => {
    const sessionUserId = "session-audit-user";
    const { db, getCapturedValues } = createAuditDb({
      actionCode: PERMISSIONS.CLINICAL_RECORDS_READ,
      id: 2,
      resultCode: "denied",
      userId: sessionUserId,
    });
    const context = createAuthorizeContext(db, sessionUserId);

    await audit.recordAuditEvent(context, {
      actionCode: PERMISSIONS.CLINICAL_RECORDS_READ,
      entityId: "patient-1",
      entityType: "patient",
      patientId: "patient-1",
      reasonCode: "missing_permission",
      resultCode: "denied",
    });

    expect(getCapturedValues()).toMatchObject({
      actionCode: PERMISSIONS.CLINICAL_RECORDS_READ,
      resultCode: "denied",
      userId: sessionUserId,
    });
  });

  test("enforcePermission denial records denied audit before FORBIDDEN", async () => {
    const sessionUserId = "session-enforce-deny";
    const { db, getCapturedValues } = createAuditDb();
    const context = createAuthorizeContext(db, sessionUserId);
    const reception = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION, {
      userId: sessionUserId,
    });

    try {
      enforcePermission(context, reception, PERMISSIONS.CLINICAL_RECORDS_READ, {
        patientId: "patient-1",
        entityType: "patient",
        entityId: "patient-1",
      });
      throw new Error("Expected FORBIDDEN");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
    }

    await flushAsyncAudit();

    expect(getCapturedValues()).toMatchObject({
      actionCode: PERMISSIONS.CLINICAL_RECORDS_READ,
      resultCode: "denied",
      userId: sessionUserId,
    });
  });

  /**
   * El caso lo ejercia facturacion con `rips.export`. Retirado el modulo, quien
   * ejerce una exportacion privilegiada y **debe** tener segundo factor es la
   * auditoria: `ihce.export` es condicional por rol, no para cualquiera.
   */
  test("auditor exportando IHCE sin segundo factor en la sesion", async () => {
    const billingUserId = "auditor-mfa-user";
    const billing = actorFromRoleMatrix(CLINICAL_ROLES.AUDITOR, {
      userId: billingUserId,
    });
    const { db, getCapturedValues } = createAuditDb({
      actionCode: PERMISSIONS.IHCE_EXPORT,
      id: 3,
      reasonCode: "mfa_required",
      resultCode: "denied",
      userId: billingUserId,
    });
    const context = {
      accessChannel: "orpc",
      auth: { api: {} },
      db,
      headers: new Headers(),
      actor: billing,
      session: {
        user: {
          email: "auditor@ibt-his.local",
          id: billingUserId,
          name: "Auditor User",
          twoFactorEnabled: false,
        },
      },
    } as unknown as Context;

    await expectForbiddenAsync(() =>
      requireMfaForPrivilegedAction(context, {
        permission: PERMISSIONS.IHCE_EXPORT,
      })
    );

    await flushAsyncAudit();

    expect(getCapturedValues()).toMatchObject({
      actionCode: PERMISSIONS.IHCE_EXPORT,
      reasonCode: "mfa_required",
      resultCode: "denied",
      userId: billingUserId,
    });
  });

  test("physician requirePatientAccess allows read when patient exists", async () => {
    const patientId = "patient-a";
    const physician = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
      userId: "physician-a",
    });
    const db = createPatientLookupDb(patientId);
    const context = {
      ...createAuthorizeContext(db, "physician-a"),
      actor: physician,
    } as unknown as Context;
    const careSpy = spyOn(
      patientHorizontalScope,
      "loadPatientCareSiteLinks"
    ).mockResolvedValue([]);

    await expect(
      requirePatientAccess(context, patientId, "read")
    ).resolves.toBe(physician);

    careSpy.mockRestore();
  });
});
