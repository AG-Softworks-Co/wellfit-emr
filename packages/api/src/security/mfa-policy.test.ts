import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { ORPCError } from "@orpc/server";

import type { Context } from "../context";
import * as accessContext from "./access-context";
import * as audit from "./audit";
import {
  hasTwoFactorEnabled,
  isBetterAuthAdminUser,
  isMfaGatedPermission,
  isMfaRequiredClinicalRole,
  isPrivilegedPermissionRequiringMfa,
  privilegedActionRequiresMfa,
  requireMfaForPrivilegedAction,
  userRequiresMfa,
} from "./mfa-policy";
import { CLINICAL_ROLES, PERMISSIONS } from "./permissions";

function createContextWithUser(user: Record<string, unknown>): Context {
  return {
    session: { user },
  } as unknown as Context;
}

describe("mfa-policy", () => {
  afterEach(() => {
    mock.restore();
  });

  test("isMfaGatedPermission recognizes gated permissions", () => {
    expect(isMfaGatedPermission(PERMISSIONS.IHCE_EXPORT)).toBe(true);
    expect(isMfaGatedPermission(PERMISSIONS.SUPPORT_IMPERSONATE)).toBe(true);
    expect(isMfaGatedPermission(PERMISSIONS.PATIENTS_READ)).toBe(false);
  });

  /**
   * Aquí estaba `rips.export`, y se fue con el módulo. **No lo sustituye
   * `ihce.export`**: ese lo tiene el médico tratante, y exigirle segundo factor
   * para entregarle a un paciente su propia historia convertiría un derecho del
   * paciente en un trámite. Sigue siendo condicional, por rol.
   */
  test("solo la impersonación exige segundo factor a cualquiera", () => {
    expect(
      isPrivilegedPermissionRequiringMfa(PERMISSIONS.SUPPORT_IMPERSONATE)
    ).toBe(true);
    expect(isPrivilegedPermissionRequiringMfa(PERMISSIONS.IHCE_EXPORT)).toBe(
      false
    );
  });

  test("isBetterAuthAdminUser matches admin role", () => {
    expect(isBetterAuthAdminUser({ role: "admin" })).toBe(true);
    expect(isBetterAuthAdminUser({ role: "user" })).toBe(false);
  });

  test("isMfaRequiredClinicalRole matches security, auditor, support", () => {
    expect(isMfaRequiredClinicalRole(CLINICAL_ROLES.SECURITY_ADMIN)).toBe(true);
    expect(isMfaRequiredClinicalRole(CLINICAL_ROLES.PHYSICIAN)).toBe(false);
  });

  test("hasTwoFactorEnabled requires explicit true", () => {
    expect(hasTwoFactorEnabled({ twoFactorEnabled: true })).toBe(true);
    expect(hasTwoFactorEnabled({ twoFactorEnabled: false })).toBe(false);
    expect(hasTwoFactorEnabled({})).toBe(false);
  });

  test("userRequiresMfa is true for Better Auth admin without clinical roles", async () => {
    const context = createContextWithUser({ role: "admin" });
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue({
      clinicalRoleCodes: [],
    } as never);

    await expect(userRequiresMfa(context)).resolves.toBe(true);
  });

  test("userRequiresMfa is true for auditor clinical role", async () => {
    const context = createContextWithUser({ role: "user" });
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue({
      clinicalRoleCodes: [CLINICAL_ROLES.AUDITOR],
    } as never);

    await expect(userRequiresMfa(context)).resolves.toBe(true);
  });

  test("userRequiresMfa is false for physician only", async () => {
    const context = createContextWithUser({ role: "user" });
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue({
      clinicalRoleCodes: [CLINICAL_ROLES.PHYSICIAN],
    } as never);

    await expect(userRequiresMfa(context)).resolves.toBe(false);
  });

  test("privilegedActionRequiresMfa is true for auditor ihce.export", async () => {
    const context = createContextWithUser({ role: "user" });
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue({
      clinicalRoleCodes: [CLINICAL_ROLES.AUDITOR],
    } as never);

    await expect(
      privilegedActionRequiresMfa(context, PERMISSIONS.IHCE_EXPORT)
    ).resolves.toBe(true);
  });

  test("privilegedActionRequiresMfa is false for physician ihce.export", async () => {
    const context = createContextWithUser({ role: "user" });
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue({
      clinicalRoleCodes: [CLINICAL_ROLES.PHYSICIAN],
    } as never);

    await expect(
      privilegedActionRequiresMfa(context, PERMISSIONS.IHCE_EXPORT)
    ).resolves.toBe(false);
  });

  test("requireMfaForPrivilegedAction denies auditor without 2FA on ihce.export", async () => {
    const context = createContextWithUser({
      role: "user",
      twoFactorEnabled: false,
    });
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue({
      clinicalRoleCodes: [CLINICAL_ROLES.AUDITOR],
    } as never);
    const auditSpy = spyOn(
      audit,
      "recordAuthorizationDenied"
    ).mockImplementation(() => undefined);

    await expect(
      requireMfaForPrivilegedAction(context, {
        permission: PERMISSIONS.IHCE_EXPORT,
      })
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "Access denied.",
    });

    expect(auditSpy).toHaveBeenCalledWith(
      context,
      PERMISSIONS.IHCE_EXPORT,
      expect.objectContaining({ reasonCode: "mfa_required" })
    );
    auditSpy.mockRestore();
  });

  test("requireMfaForPrivilegedAction allows physician ihce.export without 2FA", async () => {
    const context = createContextWithUser({
      role: "user",
      twoFactorEnabled: false,
    });
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue({
      clinicalRoleCodes: [CLINICAL_ROLES.PHYSICIAN],
    } as never);

    await expect(
      requireMfaForPrivilegedAction(context, {
        permission: PERMISSIONS.IHCE_EXPORT,
      })
    ).resolves.toBeUndefined();
  });

  test("requireMfaForPrivilegedAction denies support without 2FA on impersonate", async () => {
    const context = createContextWithUser({
      role: "user",
      twoFactorEnabled: false,
    });
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue({
      clinicalRoleCodes: [CLINICAL_ROLES.SUPPORT],
    } as never);
    const auditSpy = spyOn(
      audit,
      "recordAuthorizationDenied"
    ).mockImplementation(() => undefined);

    await expect(
      requireMfaForPrivilegedAction(context, {
        permission: PERMISSIONS.SUPPORT_IMPERSONATE,
      })
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "Access denied.",
    });

    expect(auditSpy).toHaveBeenCalledWith(
      context,
      PERMISSIONS.SUPPORT_IMPERSONATE,
      expect.objectContaining({ reasonCode: "mfa_required" })
    );
    auditSpy.mockRestore();
  });

  test("requireMfaForPrivilegedAction allows support with 2FA on impersonate", async () => {
    const context = createContextWithUser({
      role: "user",
      twoFactorEnabled: true,
    });
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue({
      clinicalRoleCodes: [CLINICAL_ROLES.SUPPORT],
    } as never);

    await expect(
      requireMfaForPrivilegedAction(context, {
        permission: PERMISSIONS.SUPPORT_IMPERSONATE,
      })
    ).resolves.toBeUndefined();
  });

  test("requireMfaForPrivilegedAction denies security_admin without 2FA on ihce.export", async () => {
    const context = createContextWithUser({
      role: "user",
      twoFactorEnabled: false,
    });
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue({
      clinicalRoleCodes: [CLINICAL_ROLES.SECURITY_ADMIN],
    } as never);

    await expect(
      requireMfaForPrivilegedAction(context, {
        permission: PERMISSIONS.IHCE_EXPORT,
      })
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "Access denied.",
    });
  });

  test("requireMfaForPrivilegedAction denies admin without 2FA on ihce.export", async () => {
    const context = createContextWithUser({
      role: "admin",
      twoFactorEnabled: false,
    });
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue({
      clinicalRoleCodes: [],
    } as never);

    try {
      await requireMfaForPrivilegedAction(context, {
        permission: PERMISSIONS.IHCE_EXPORT,
      });
      throw new Error("Expected FORBIDDEN");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    }
  });
});
