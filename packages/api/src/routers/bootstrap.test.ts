import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { account, user } from "@ibt-his-platform/db/schema/auth";
import { userClinicalRole } from "@ibt-his-platform/db/schema/clinical";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
import * as rbacSync from "../security/rbac-sync";
import { appRouter } from "./index";

interface BootstrapClient {
  bootstrap: {
    createFirstAdmin(input: {
      email: string;
      name: string;
      password: string;
    }): Promise<{
      requiresBootstrap: false;
      user: { email: string; id: string; name: string };
    }>;
    status(): Promise<{ requiresBootstrap: boolean }>;
  };
}

function createCountSelect(value: number) {
  const from = mock(async () => [{ value }]);
  return mock(() => ({ from }));
}

function createBootstrapClient(options: {
  db: Context["db"];
}): BootstrapClient {
  return createRouterClient(appRouter, {
    context: {
      db: options.db,
      headers: new Headers(),
      session: null,
    } as Context,
  }) as unknown as BootstrapClient;
}

afterEach(() => {
  mock.restore();
});

describe("bootstrapRouter", () => {
  test("reports bootstrap required only when there are no users", async () => {
    const emptyClient = createBootstrapClient({
      db: {
        select: createCountSelect(0),
      } as unknown as Context["db"],
    });
    const initializedClient = createBootstrapClient({
      db: {
        select: createCountSelect(1),
      } as unknown as Context["db"],
    });

    await expect(emptyClient.bootstrap.status()).resolves.toEqual({
      requiresBootstrap: true,
    });
    await expect(initializedClient.bootstrap.status()).resolves.toEqual({
      requiresBootstrap: false,
    });
  });

  test("creates the first Better Auth admin and security_admin role link", async () => {
    spyOn(rbacSync, "syncRbacMatrix").mockResolvedValue({
      permissions: { inserted: 0, updated: 0 },
      rolePermissions: { deleted: 0, inserted: 0 },
      roles: { inserted: 0, updated: 0 },
    });

    const insertedRows: { table: unknown; values: unknown }[] = [];
    const insert = mock((table: unknown) => ({
      values: mock((values: unknown) => {
        insertedRows.push({ table, values });
      }),
    }));
    const txSelect = mock((projection?: unknown) => {
      if (
        projection &&
        typeof projection === "object" &&
        "value" in projection
      ) {
        return { from: mock(async () => [{ value: 0 }]) };
      }
      return {
        from: mock(() => ({
          where: mock(() => ({
            limit: mock(async () => [{ id: "security-admin-role-id" }]),
          })),
        })),
      };
    });
    const transaction = mock(async (handler: (tx: unknown) => unknown) =>
      handler({ insert, select: txSelect })
    );
    const db = {
      select: createCountSelect(0),
      transaction,
    } as unknown as Context["db"];

    const result = await createBootstrapClient({
      db,
    }).bootstrap.createFirstAdmin({
      email: " Admin@Example.com ",
      name: "Admin Principal",
      password: "password123",
    });

    expect(result.requiresBootstrap).toBe(false);
    expect(result.user.email).toBe("admin@example.com");
    expect(result.user.name).toBe("Admin Principal");
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(rbacSync.syncRbacMatrix).toHaveBeenCalledWith(db);

    const authUser = insertedRows.find((row) => row.table === user)?.values as {
      role?: string;
    };
    const authAccount = insertedRows.find((row) => row.table === account)
      ?.values as { password?: string; providerId?: string };
    const clinicalGrant = insertedRows.find(
      (row) => row.table === userClinicalRole
    )?.values as { roleId?: string; siteId?: string | null };

    expect(authUser.role).toBe("admin");
    expect(authAccount.providerId).toBe("credential");
    expect(authAccount.password).toBeString();
    expect(authAccount.password).not.toBe("password123");
    expect(clinicalGrant.roleId).toBe("security-admin-role-id");
    expect(clinicalGrant.siteId).toBeNull();
  });

  test("rejects first-admin creation after any user exists", async () => {
    const client = createBootstrapClient({
      db: {
        select: createCountSelect(1),
      } as unknown as Context["db"],
    });

    try {
      await client.bootstrap.createFirstAdmin({
        email: "admin@example.com",
        name: "Admin",
        password: "password123",
      });
      throw new Error("Expected createFirstAdmin to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    }
  });
});
