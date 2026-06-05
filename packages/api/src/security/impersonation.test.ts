import { describe, expect, mock, test } from "bun:test";
import { ORPCError } from "@orpc/server";

import type { AuthenticatedContext } from "../context";
import { createAuditChainSelect } from "../test-utils";
import {
  IMPERSONATION_AUDIT_ACTIONS,
  recordImpersonationEnd,
  recordImpersonationStart,
  requireActiveImpersonationSession,
} from "./impersonation";

function createAuditDb() {
  const returning = mock(async () => [{ id: 1 }]);
  const values = mock(() => ({ returning }));
  const insert = mock(() => ({ values }));
  const select = mock(() => createAuditChainSelect());
  return {
    db: { insert, select } as unknown as AuthenticatedContext["db"],
    values,
  };
}

function impersonationContext(
  impersonatedUserId: string,
  supportUserId: string
): AuthenticatedContext {
  return {
    accessChannel: "orpc",
    db: createAuditDb().db,
    headers: new Headers(),
    session: {
      user: {
        id: impersonatedUserId,
        email: "patient@example.com",
        name: "Patient User",
      },
      session: {
        id: "impersonation-session",
        userId: impersonatedUserId,
        impersonatedBy: supportUserId,
        token: "token",
        expiresAt: new Date("2026-12-31T00:00:00.000Z"),
        createdAt: new Date("2026-06-01T00:00:00.000Z"),
        updatedAt: new Date("2026-06-01T00:00:00.000Z"),
      },
    },
  } as unknown as AuthenticatedContext;
}

describe("requireActiveImpersonationSession", () => {
  test("returns impersonated and support user ids when session is impersonating", () => {
    const context = impersonationContext("patient-user", "support-user");

    expect(requireActiveImpersonationSession(context)).toEqual({
      impersonatedUserId: "patient-user",
      supportUserId: "support-user",
    });
  });

  test("denies when session is not impersonating", () => {
    const context = {
      session: {
        user: { id: "support-user" },
        session: {
          id: "session",
          userId: "support-user",
        },
      },
    } as unknown as AuthenticatedContext;

    expect(() => requireActiveImpersonationSession(context)).toThrow(ORPCError);
    try {
      requireActiveImpersonationSession(context);
    } catch (error) {
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    }
  });
});

describe("impersonation audit", () => {
  test("recordImpersonationStart writes start action for target user", async () => {
    const { db, values } = createAuditDb();
    const context = {
      ...impersonationContext("patient-user", "support-user"),
      db,
    };

    recordImpersonationStart(context, "target-user");

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        actionCode: IMPERSONATION_AUDIT_ACTIONS.START,
        entityId: "target-user",
        entityType: "user",
        resultCode: "success",
        userId: "patient-user",
      })
    );
  });

  test("recordImpersonationEnd writes end action with support user reason", async () => {
    const { db, values } = createAuditDb();
    const context = {
      ...impersonationContext("patient-user", "support-user"),
      db,
    };

    recordImpersonationEnd(context, {
      impersonatedUserId: "patient-user",
      supportUserId: "support-user",
    });

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        actionCode: IMPERSONATION_AUDIT_ACTIONS.END,
        entityId: "patient-user",
        entityType: "user",
        reasonCode: "support_user:support-user",
        resultCode: "success",
        userId: "patient-user",
      })
    );
  });
});
