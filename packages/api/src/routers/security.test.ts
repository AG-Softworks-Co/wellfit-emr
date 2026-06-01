import { describe, expect, spyOn, test } from "bun:test";
import { createRouterClient } from "@orpc/server";

import type { Context } from "../context";
import { physicianActorForTests } from "../test-utils";
// biome-ignore lint/performance/noNamespaceImport: spyOn requires the module object in tests
import * as accessContext from "../security/access-context";
// biome-ignore lint/performance/noNamespaceImport: spyOn requires the module object in tests
import * as mfaPolicy from "../security/mfa-policy";
import { appRouter } from "./index";

interface SecurityClient {
  security: {
    getMyAccess(): Promise<{
      permissions: string[];
      clinicalRoleCodes: string[];
      twoFactorEnabled: boolean;
      requiresMfaEnrollment: boolean;
    }>;
  };
}

const session = {
  user: {
    email: "clinician@example.com",
    id: "clinician-id",
    name: "Clinician",
    twoFactorEnabled: true,
  },
};

function createSecurityClient(): SecurityClient {
  return createRouterClient(appRouter, {
    context: {
      session,
      headers: new Headers(),
    } as unknown as Context,
  }) as unknown as SecurityClient;
}

describe("security.getMyAccess", () => {
  test("returns sorted permissions and MFA enrollment flag", async () => {
    const actor = physicianActorForTests(session.user.id);
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue(actor);
    spyOn(mfaPolicy, "userRequiresMfa").mockResolvedValue(true);

    const result = await createSecurityClient().security.getMyAccess();

    expect(result.clinicalRoleCodes).toEqual([...actor.clinicalRoleCodes]);
    const expectedPermissions = [...actor.permissions].sort((a, b) =>
      a.localeCompare(b)
    );
    expect(result.permissions).toEqual(expectedPermissions);
    expect(result.twoFactorEnabled).toBe(true);
    expect(result.requiresMfaEnrollment).toBe(false);
  });

  test("requiresMfaEnrollment when policy requires MFA and 2FA is off", async () => {
    const actor = physicianActorForTests(session.user.id);
    spyOn(accessContext, "getActorAccessContext").mockResolvedValue(actor);
    spyOn(mfaPolicy, "userRequiresMfa").mockResolvedValue(true);

    const client = createRouterClient(appRouter, {
      context: {
        session: {
          user: { ...session.user, twoFactorEnabled: false },
        },
        headers: new Headers(),
      } as unknown as Context,
    }) as unknown as SecurityClient;

    const result = await client.security.getMyAccess();

    expect(result.twoFactorEnabled).toBe(false);
    expect(result.requiresMfaEnrollment).toBe(true);
  });
});
