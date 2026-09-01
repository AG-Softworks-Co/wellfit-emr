import { describe, expect, mock, test } from "bun:test";
import { user } from "@ibt-his-platform/db/schema/auth";
import {
  clinicalRole,
  practitioner,
  site,
  userClinicalRole,
  userPractitionerLink,
} from "@ibt-his-platform/db/schema/clinical";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES } from "../security/permissions";
import {
  createAuditChainSelect,
  createAuditInsertCapture,
  createAuthorizationAwareDb,
  createPatientCareSiteLinksSelectDistinct,
  createTestContext,
  isAuditChainProjection,
} from "../test-utils";
import { appRouter } from "./index";

interface AdminClient {
  admin: {
    assignClinicalRole(input: unknown): Promise<unknown>;
    banUser(input: unknown): Promise<unknown>;
    createUser(input: unknown): Promise<unknown>;
    getPractitionerAccess(input: unknown): Promise<{
      clinicalRoles: Record<string, unknown>[];
      links: Record<string, unknown>[];
    }>;
    getUser(input: unknown): Promise<unknown>;
    hasPermission(input: unknown): Promise<unknown>;
    impersonateUser(input: unknown): Promise<unknown>;
    linkPractitionerUser(input: unknown): Promise<unknown>;
    listClinicalRoles(): Promise<{
      roles: Record<string, unknown>[];
    }>;
    listUserPractitionerLinks(input: unknown): Promise<{
      links: Record<string, unknown>[];
    }>;
    listUserSessions(input: unknown): Promise<unknown>;
    listUsers(input: unknown): Promise<unknown>;
    removeClinicalRole(input: unknown): Promise<unknown>;
    removeUser(input: unknown): Promise<unknown>;
    revokeUserSession(input: unknown): Promise<unknown>;
    revokeUserSessions(input: unknown): Promise<unknown>;
    setRole(input: unknown): Promise<unknown>;
    setUserPassword(input: unknown): Promise<unknown>;
    stopImpersonating(): Promise<unknown>;
    unlinkPractitionerUser(input: unknown): Promise<unknown>;
    unbanUser(input: unknown): Promise<unknown>;
    updateUser(input: unknown): Promise<unknown>;
  };
}

const headers = new Headers({
  cookie: "better-auth.session_token=test-token",
});

const session = {
  user: {
    id: "admin-id",
    email: "admin@example.com",
    name: "Admin",
  },
  session: {
    id: "session-id",
    token: "test-token",
    userId: "admin-id",
    expiresAt: new Date("2026-04-24T00:00:00.000Z"),
    createdAt: new Date("2026-04-23T00:00:00.000Z"),
    updatedAt: new Date("2026-04-23T00:00:00.000Z"),
  },
};

function createMockContext(api: Record<string, unknown>): Context {
  return {
    ...createTestContext({
      actor: actorFromRoleMatrix(CLINICAL_ROLES.SECURITY_ADMIN, {
        userId: session.user.id,
      }),
      db: createAuthorizationAwareDb({
        insert: mock(),
        select: mock(() => ({ from: () => createSelectChain([]) })),
      }) as unknown as Context["db"],
      sessionUser: session.user,
    }),
    auth: { api },
    headers,
    session,
  } as Context;
}

describe("adminRouter", () => {
  test("requires an authenticated session", async () => {
    const client = createRouterClient(appRouter, {
      context: {
        auth: {
          api: {},
        },
        headers,
        session: null,
      } as Context,
    }) as unknown as AdminClient;

    expect(client.admin).toBeDefined();

    try {
      await client.admin.listUsers({});
      throw new Error("Expected listUsers to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"UNAUTHORIZED", unknown>).code).toBe(
        "UNAUTHORIZED"
      );
    }
  });

  test("forwards listUsers query and request headers to Better Auth", async () => {
    const listUsers = mock(async () => ({
      total: 1,
      users: [{ id: "user-id" }],
    }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ listUsers }),
    }) as unknown as AdminClient;

    const result = await client.admin.listUsers({
      limit: 10,
      offset: 20,
      searchField: "email",
      searchOperator: "contains",
      searchValue: "patient",
      sortBy: "name",
      sortDirection: "asc",
    });

    expect(result).toEqual({
      total: 1,
      users: [{ id: "user-id" }],
    });
    expect(listUsers).toHaveBeenCalledWith({
      headers,
      query: {
        limit: 10,
        offset: 20,
        searchField: "email",
        searchOperator: "contains",
        searchValue: "patient",
        sortBy: "name",
        sortDirection: "asc",
      },
    });
  });

  test("forwards createUser body to Better Auth", async () => {
    const createUser = mock(async () => ({
      user: { email: "new@example.com", id: "new-user-id" },
    }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ createUser }),
    }) as unknown as AdminClient;

    await client.admin.createUser({
      email: "new@example.com",
      name: "New User",
      password: "secure-password",
      role: "user",
    });

    expect(createUser).toHaveBeenCalledWith({
      body: {
        email: "new@example.com",
        name: "New User",
        password: "secure-password",
        role: "user",
      },
      headers,
    });
  });

  test("forwards getUser query to Better Auth", async () => {
    const getUser = mock(async () => ({
      id: "user-id",
      email: "user@example.com",
    }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ getUser }),
    }) as unknown as AdminClient;

    const result = await client.admin.getUser({ id: "user-id" });

    expect(result).toEqual({ id: "user-id", email: "user@example.com" });
    expect(getUser).toHaveBeenCalledWith({
      headers,
      query: { id: "user-id" },
    });
  });

  test("forwards setRole body to Better Auth", async () => {
    const setRole = mock(async () => ({
      user: { id: "user-id", role: "admin" },
    }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ setRole }),
    }) as unknown as AdminClient;

    const result = await client.admin.setRole({
      userId: "user-id",
      role: "admin",
    });

    expect(result).toEqual({ user: { id: "user-id", role: "admin" } });
    expect(setRole).toHaveBeenCalledWith({
      body: { userId: "user-id", role: "admin" },
      headers,
    });
  });

  test("forwards setUserPassword body to Better Auth", async () => {
    const setUserPassword = mock(async () => ({ status: true }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ setUserPassword }),
    }) as unknown as AdminClient;

    const result = await client.admin.setUserPassword({
      userId: "user-id",
      newPassword: "new-password",
    });

    expect(result).toEqual({ status: true });
    expect(setUserPassword).toHaveBeenCalledWith({
      body: { userId: "user-id", newPassword: "new-password" },
      headers,
    });
  });

  test("forwards updateUser body to Better Auth", async () => {
    const updateUser = mock(async () => ({
      id: "user-id",
      name: "Updated Name",
    }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ updateUser }),
    }) as unknown as AdminClient;

    const result = await client.admin.updateUser({
      userId: "user-id",
      data: { name: "Updated Name" },
    });

    expect(result).toEqual({ id: "user-id", name: "Updated Name" });
    expect(updateUser).toHaveBeenCalledWith({
      body: { userId: "user-id", data: { name: "Updated Name" } },
      headers,
    });
  });

  test("forwards banUser body to Better Auth", async () => {
    const banUser = mock(async () => ({
      user: { id: "user-id", banned: true },
    }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ banUser }),
    }) as unknown as AdminClient;

    const result = await client.admin.banUser({
      userId: "user-id",
      banReason: "Spamming",
      banExpiresIn: 86_400,
    });

    expect(result).toEqual({ user: { id: "user-id", banned: true } });
    expect(banUser).toHaveBeenCalledWith({
      body: { userId: "user-id", banReason: "Spamming", banExpiresIn: 86_400 },
      headers,
    });
  });

  test("forwards unbanUser body to Better Auth", async () => {
    const unbanUser = mock(async () => ({
      user: { id: "user-id", banned: false },
    }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ unbanUser }),
    }) as unknown as AdminClient;

    const result = await client.admin.unbanUser({ userId: "user-id" });

    expect(result).toEqual({ user: { id: "user-id", banned: false } });
    expect(unbanUser).toHaveBeenCalledWith({
      body: { userId: "user-id" },
      headers,
    });
  });

  test("forwards listUserSessions body to Better Auth", async () => {
    const listUserSessions = mock(async () => ({
      sessions: [{ id: "session-id" }],
    }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ listUserSessions }),
    }) as unknown as AdminClient;

    const result = await client.admin.listUserSessions({ userId: "user-id" });

    expect(result).toEqual({ sessions: [{ id: "session-id" }] });
    expect(listUserSessions).toHaveBeenCalledWith({
      body: { userId: "user-id" },
      headers,
    });
  });

  test("forwards revokeUserSession body to Better Auth", async () => {
    const revokeUserSession = mock(async () => ({ success: true }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ revokeUserSession }),
    }) as unknown as AdminClient;

    const result = await client.admin.revokeUserSession({
      sessionToken: "token-to-revoke",
    });

    expect(result).toEqual({ success: true });
    expect(revokeUserSession).toHaveBeenCalledWith({
      body: { sessionToken: "token-to-revoke" },
      headers,
    });
  });

  test("forwards revokeUserSessions body to Better Auth", async () => {
    const revokeUserSessions = mock(async () => ({ success: true }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ revokeUserSessions }),
    }) as unknown as AdminClient;

    const result = await client.admin.revokeUserSessions({ userId: "user-id" });

    expect(result).toEqual({ success: true });
    expect(revokeUserSessions).toHaveBeenCalledWith({
      body: { userId: "user-id" },
      headers,
    });
  });

  test("forwards impersonateUser body to Better Auth", async () => {
    const impersonateUser = mock(async () => ({
      session: { token: "impersonated-token" },
      user: { id: "user-id" },
    }));
    const supportActor = actorFromRoleMatrix(CLINICAL_ROLES.SUPPORT, {
      userId: session.user.id,
    });
    const client = createRouterClient(appRouter, {
      context: {
        ...createTestContext({
          actor: supportActor,
          db: createAuthorizationAwareDb({
            insert: mock(),
            select: mock(),
          }) as unknown as Context["db"],
          sessionUser: {
            ...session.user,
            twoFactorEnabled: true,
          },
        }),
        auth: { api: { impersonateUser } },
        headers,
        session: {
          ...session,
          user: {
            ...session.user,
            twoFactorEnabled: true,
          },
        },
      } as unknown as Context,
    }) as unknown as AdminClient;

    const result = await client.admin.impersonateUser({ userId: "user-id" });

    expect(result).toEqual({
      session: { token: "impersonated-token" },
      user: { id: "user-id" },
    });
    expect(impersonateUser).toHaveBeenCalledWith({
      body: { userId: "user-id" },
      headers,
    });
  });

  test("forwards stopImpersonating to Better Auth", async () => {
    const stopImpersonating = mock(async () => ({
      session: { token: "admin-token" },
      user: { id: "admin-id" },
    }));
    const client = createRouterClient(appRouter, {
      context: {
        ...createMockContext({ stopImpersonating }),
        session: {
          ...session,
          session: {
            ...session.session,
            impersonatedBy: "support-user-id",
          },
        },
      },
    }) as unknown as AdminClient;

    const result = await client.admin.stopImpersonating();

    expect(result).toEqual({
      session: { token: "admin-token" },
      user: { id: "admin-id" },
    });
    expect(stopImpersonating).toHaveBeenCalledWith({
      headers,
    });
  });

  test("stopImpersonating succeeds without support.impersonate on impersonated actor", async () => {
    const stopImpersonating = mock(async () => ({
      session: { token: "support-token" },
      user: { id: "support-user-id" },
    }));
    const receptionActor = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION, {
      userId: "patient-user-id",
    });

    const client = createRouterClient(appRouter, {
      context: {
        ...createTestContext({
          actor: receptionActor,
          db: createAuthorizationAwareDb({
            insert: mock(),
            select: mock(),
          }) as unknown as Context["db"],
          sessionUser: { id: "patient-user-id", name: "Patient User" },
        }),
        auth: { api: { stopImpersonating } },
        headers,
        session: {
          user: {
            id: "patient-user-id",
            email: "patient@example.com",
            name: "Patient User",
          },
          session: {
            id: "impersonation-session",
            token: "impersonation-token",
            userId: "patient-user-id",
            impersonatedBy: "support-user-id",
            expiresAt: new Date("2026-12-31T00:00:00.000Z"),
            createdAt: new Date("2026-06-01T00:00:00.000Z"),
            updatedAt: new Date("2026-06-01T00:00:00.000Z"),
          },
        },
      } as unknown as Context,
    }) as unknown as AdminClient;

    const result = await client.admin.stopImpersonating();

    expect(result).toEqual({
      session: { token: "support-token" },
      user: { id: "support-user-id" },
    });
    expect(stopImpersonating).toHaveBeenCalledWith({ headers });
  });

  test("stopImpersonating rejects when session is not impersonating", async () => {
    const stopImpersonating = mock(() => {
      throw new Error("stopImpersonating should not be called");
    });
    const receptionActor = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION, {
      userId: "patient-user-id",
    });

    const client = createRouterClient(appRouter, {
      context: createTestContext({
        actor: receptionActor,
        sessionUser: { id: "patient-user-id" },
      }),
    }) as unknown as AdminClient;

    try {
      await client.admin.stopImpersonating();
      throw new Error("Expected stopImpersonating to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    }

    expect(stopImpersonating).not.toHaveBeenCalled();
  });

  test("forwards removeUser body to Better Auth", async () => {
    const removeUser = mock(async () => ({ success: true }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ removeUser }),
    }) as unknown as AdminClient;

    const result = await client.admin.removeUser({ userId: "user-id" });

    expect(result).toEqual({ success: true });
    expect(removeUser).toHaveBeenCalledWith({
      body: { userId: "user-id" },
      headers,
    });
  });

  test("normalizes hasPermission permission alias", async () => {
    const userHasPermission = mock(async () => ({
      error: null,
      success: true,
    }));
    const client = createRouterClient(appRouter, {
      context: createMockContext({ userHasPermission }),
    }) as unknown as AdminClient;

    const result = await client.admin.hasPermission({
      permission: {
        user: ["delete"],
      },
      role: "admin",
    });

    expect(result).toEqual({
      error: null,
      success: true,
    });
    expect(userHasPermission).toHaveBeenCalledWith({
      body: {
        permissions: {
          user: ["delete"],
        },
        role: "admin",
        userId: undefined,
      },
      headers,
    });
  });
});

interface SelectChain {
  limit: () => Promise<unknown[]>;
  offset: () => Promise<unknown[]>;
  orderBy: () => unknown;
  where: () => unknown;
}

function createSelectChain(rows: unknown[]): Promise<unknown[]> & SelectChain {
  const chain = Promise.resolve(rows) as Promise<unknown[]> & SelectChain;
  chain.limit = mock(async () => rows);
  chain.offset = mock(async () => rows);
  chain.orderBy = mock(() => chain);
  chain.where = mock(() => chain);
  return chain;
}

interface PractitionerAccessDbOptions {
  adminRows?: unknown[];
  clinicalRoles?: unknown[];
  existingActiveLink?: boolean;
  existingActiveRole?: boolean;
  linkSummaries?: unknown[];
  links?: unknown[];
  practitionerExists?: boolean;
  roleCatalog?: unknown[];
  roleExists?: boolean;
  siteExists?: boolean;
  targetBanned?: boolean;
  targetRole?: string;
  userExists?: boolean;
}

function createPractitionerAccessDb(options: PractitionerAccessDbOptions = {}) {
  const inserted: { links: unknown[]; roles: unknown[] } = {
    links: [],
    roles: [],
  };
  const updated: { links: unknown[]; roles: unknown[] } = {
    links: [],
    roles: [],
  };

  const from = mock((table?: unknown, projection?: unknown) => {
    if (table === userPractitionerLink) {
      return {
        innerJoin: mock((joined?: unknown) =>
          createSelectChain(
            joined === user
              ? (options.links ?? [])
              : (options.linkSummaries ?? [])
          )
        ),
        where: mock(() =>
          createSelectChain(
            options.existingActiveLink ? [{ id: "existing-link" }] : []
          )
        ),
      };
    }
    if (table === user) {
      const projectionKeys =
        projection !== null && typeof projection === "object"
          ? Object.keys(projection as object)
          : [];
      if (projectionKeys.includes("role")) {
        return createSelectChain([
          {
            banned: options.targetBanned ?? false,
            role: options.targetRole ?? "admin",
          },
        ]);
      }
      if (projectionKeys.includes("banned")) {
        return createSelectChain(
          options.adminRows ?? [{ banned: false, id: "admin-id" }]
        );
      }
      return createSelectChain(
        options.userExists === false
          ? []
          : [
              {
                email: "dr@example.com",
                id: "link-user-id",
                name: "Dra. Vinculada",
              },
            ]
      );
    }
    if (table === practitioner) {
      return createSelectChain(
        options.practitionerExists === false ? [] : [{ id: "practitioner-id" }]
      );
    }
    if (table === clinicalRole) {
      const isLookup =
        projection !== null &&
        typeof projection === "object" &&
        "id" in (projection as object);
      if (!isLookup) {
        return createSelectChain(
          options.roleCatalog ?? [
            { code: "physician", name: "Médico" },
            { code: "nurse", name: "Enfermería" },
          ]
        );
      }
      return createSelectChain(
        options.roleExists === false
          ? []
          : [{ code: "physician", id: "role-id", name: "Médico" }]
      );
    }
    if (table === site) {
      return createSelectChain(
        options.siteExists === false ? [] : [{ id: "site-id" }]
      );
    }
    if (table === userClinicalRole) {
      return {
        innerJoin: mock(() => createSelectChain(options.clinicalRoles ?? [])),
        where: mock(() =>
          createSelectChain(
            options.existingActiveRole ? [{ id: "existing-assignment" }] : []
          )
        ),
      };
    }
    return createSelectChain([]);
  });

  const select = mock((projection?: unknown) => {
    if (isAuditChainProjection(projection)) {
      return createAuditChainSelect();
    }
    return { from: (table?: unknown) => from(table, projection) };
  });

  const auditCapture = createAuditInsertCapture();
  const insert = mock((table?: unknown) => {
    if (table === userPractitionerLink || table === userClinicalRole) {
      return {
        values: mock((values?: unknown) => {
          if (table === userPractitionerLink) {
            inserted.links.push(values);
          } else {
            inserted.roles.push(values);
          }
        }),
      };
    }
    return auditCapture.insert();
  });

  const update = mock((table?: unknown) => ({
    set: mock((values?: unknown) => ({
      where: mock(() => {
        if (table === userPractitionerLink) {
          updated.links.push(values);
        }
        if (table === userClinicalRole) {
          updated.roles.push(values);
        }
        return { changes: 1 };
      }),
    })),
  }));

  return {
    db: {
      insert,
      select,
      selectDistinct: createPatientCareSiteLinksSelectDistinct([]),
      update,
    } as unknown as Context["db"],
    inserted,
    updated,
  };
}

function createPractitionerAccessContext(
  db: Context["db"],
  api: Record<string, unknown> = {}
): Context {
  return {
    ...createTestContext({
      actor: actorFromRoleMatrix(CLINICAL_ROLES.SECURITY_ADMIN, {
        userId: session.user.id,
      }),
      db,
      sessionUser: session.user,
    }),
    auth: { api },
    headers,
    session,
  } as Context;
}

describe("adminRouter practitioner access", () => {
  test("getPractitionerAccess returns active links and clinical roles", async () => {
    const effectiveFrom = new Date("2026-01-01T00:00:00.000Z");
    const { db } = createPractitionerAccessDb({
      clinicalRoles: [
        {
          effectiveFrom,
          effectiveTo: null,
          id: "assignment-id",
          roleCode: "physician",
          roleName: "Médico",
          siteId: null,
          userId: "link-user-id",
        },
      ],
      links: [
        {
          email: "dr@example.com",
          effectiveFrom,
          linkType: "primary",
          name: "Dra. Vinculada",
          userId: "link-user-id",
        },
      ],
    });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    const result = await client.admin.getPractitionerAccess({
      practitionerId: "practitioner-id",
    });

    expect(result.links).toHaveLength(1);
    expect(result.clinicalRoles).toHaveLength(1);
    expect(result.clinicalRoles[0]).toMatchObject({
      roleCode: "physician",
      userId: "link-user-id",
    });
  });

  test("getPractitionerAccess skips clinical roles query without links", async () => {
    const { db } = createPractitionerAccessDb({ links: [] });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    const result = await client.admin.getPractitionerAccess({
      practitionerId: "practitioner-id",
    });

    expect(result.links).toEqual([]);
    expect(result.clinicalRoles).toEqual([]);
  });

  test("linkPractitionerUser inserts an active primary link", async () => {
    const { db, inserted } = createPractitionerAccessDb();
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    const result = await client.admin.linkPractitionerUser({
      practitionerId: "practitioner-id",
      userId: "link-user-id",
    });

    expect(result).toMatchObject({
      email: "dr@example.com",
      linkType: "primary",
      userId: "link-user-id",
    });
    expect(inserted.links).toHaveLength(1);
    expect(inserted.links[0]).toMatchObject({
      linkType: "primary",
      practitionerId: "practitioner-id",
      userId: "link-user-id",
    });
  });

  test("linkPractitionerUser rejects unknown practitioner", async () => {
    const { db } = createPractitionerAccessDb({ practitionerExists: false });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    try {
      await client.admin.linkPractitionerUser({
        practitionerId: "missing",
        userId: "link-user-id",
      });
      throw new Error("Expected linkPractitionerUser to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe("NOT_FOUND");
    }
  });

  test("linkPractitionerUser rejects unknown user", async () => {
    const { db } = createPractitionerAccessDb({ userExists: false });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    try {
      await client.admin.linkPractitionerUser({
        practitionerId: "practitioner-id",
        userId: "missing",
      });
      throw new Error("Expected linkPractitionerUser to reject");
    } catch (error) {
      expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe("NOT_FOUND");
    }
  });

  test("linkPractitionerUser rejects duplicate active link", async () => {
    const { db } = createPractitionerAccessDb({ existingActiveLink: true });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    try {
      await client.admin.linkPractitionerUser({
        practitionerId: "practitioner-id",
        userId: "link-user-id",
      });
      throw new Error("Expected linkPractitionerUser to reject");
    } catch (error) {
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("unlinkPractitionerUser closes the active link", async () => {
    const { db, updated } = createPractitionerAccessDb({
      existingActiveLink: true,
    });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    const result = await client.admin.unlinkPractitionerUser({
      practitionerId: "practitioner-id",
      userId: "link-user-id",
    });

    expect(result).toEqual({ success: true });
    expect(updated.links).toHaveLength(1);
    expect(updated.links[0]).toMatchObject({ effectiveTo: expect.any(Date) });
  });

  test("unlinkPractitionerUser rejects without an active link", async () => {
    const { db } = createPractitionerAccessDb();
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    try {
      await client.admin.unlinkPractitionerUser({
        practitionerId: "practitioner-id",
        userId: "link-user-id",
      });
      throw new Error("Expected unlinkPractitionerUser to reject");
    } catch (error) {
      expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe("NOT_FOUND");
    }
  });

  test("listClinicalRoles returns the synced catalog", async () => {
    const { db } = createPractitionerAccessDb({
      roleCatalog: [
        { code: "nurse", name: "Enfermería" },
        { code: "physician", name: "Médico" },
      ],
    });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    const result = await client.admin.listClinicalRoles();

    expect(result.roles).toHaveLength(2);
  });

  test("assignClinicalRole inserts an active assignment", async () => {
    const { db, inserted } = createPractitionerAccessDb();
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    const result = await client.admin.assignClinicalRole({
      roleCode: "physician",
      userId: "link-user-id",
    });

    expect(result).toMatchObject({
      effectiveTo: null,
      roleCode: "physician",
      siteId: null,
      userId: "link-user-id",
    });
    expect(inserted.roles).toHaveLength(1);
    expect(inserted.roles[0]).toMatchObject({
      roleId: "role-id",
      siteId: null,
    });
  });

  test("assignClinicalRole rejects unknown role code", async () => {
    const { db } = createPractitionerAccessDb({ roleExists: false });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    try {
      await client.admin.assignClinicalRole({
        roleCode: "unknown-role",
        userId: "link-user-id",
      });
      throw new Error("Expected assignClinicalRole to reject");
    } catch (error) {
      expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe("NOT_FOUND");
    }
  });

  test("assignClinicalRole rejects duplicate active assignment", async () => {
    const { db } = createPractitionerAccessDb({ existingActiveRole: true });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    try {
      await client.admin.assignClinicalRole({
        roleCode: "physician",
        userId: "link-user-id",
      });
      throw new Error("Expected assignClinicalRole to reject");
    } catch (error) {
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });

  test("removeClinicalRole closes the active assignment", async () => {
    const { db, updated } = createPractitionerAccessDb({
      existingActiveRole: true,
    });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    const result = await client.admin.removeClinicalRole({
      roleCode: "physician",
      userId: "link-user-id",
    });

    expect(result).toEqual({ success: true });
    expect(updated.roles).toHaveLength(1);
    expect(updated.roles[0]).toMatchObject({ effectiveTo: expect.any(Date) });
  });

  test("removeClinicalRole rejects without an active assignment", async () => {
    const { db } = createPractitionerAccessDb();
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    try {
      await client.admin.removeClinicalRole({
        roleCode: "physician",
        userId: "link-user-id",
      });
      throw new Error("Expected removeClinicalRole to reject");
    } catch (error) {
      expect((error as ORPCError<"NOT_FOUND", unknown>).code).toBe("NOT_FOUND");
    }
  });

  test("listUserPractitionerLinks resolves practitioner names per user", async () => {
    const { db } = createPractitionerAccessDb({
      linkSummaries: [
        {
          practitionerId: "practitioner-id",
          practitionerName: "Dra. Carolina Mendoza",
          userId: "user-id",
        },
      ],
    });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    const result = await client.admin.listUserPractitionerLinks({
      userIds: ["user-id", "other-user-id"],
    });

    expect(result.links).toHaveLength(1);
    expect(result.links[0]).toMatchObject({
      practitionerName: "Dra. Carolina Mendoza",
      userId: "user-id",
    });
  });

  test("listUserPractitionerLinks skips the query for empty user lists", async () => {
    const { db } = createPractitionerAccessDb();
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db),
    }) as unknown as AdminClient;

    const result = await client.admin.listUserPractitionerLinks({
      userIds: [],
    });

    expect(result.links).toEqual([]);
  });

  test("practitioner access endpoints require admin.users permissions", async () => {
    const { db } = createPractitionerAccessDb();
    const physicianContext = {
      ...createTestContext({
        actor: actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
          userId: "physician-user-id",
        }),
        db,
        sessionUser: { ...session.user, id: "physician-user-id" },
      }),
      auth: { api: {} },
      headers,
      session,
    } as Context;
    const client = createRouterClient(appRouter, {
      context: physicianContext,
    }) as unknown as AdminClient;

    try {
      await client.admin.getPractitionerAccess({ practitionerId: "p" });
      throw new Error("Expected getPractitionerAccess to reject");
    } catch (error) {
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    }

    try {
      await client.admin.linkPractitionerUser({
        practitionerId: "p",
        userId: "u",
      });
      throw new Error("Expected linkPractitionerUser to reject");
    } catch (error) {
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    }
  });
});

describe("adminRouter last admin softlock", () => {
  test("setRole rejects demoting the last active admin", async () => {
    const setRole = mock(async () => ({
      user: { id: "admin-id", role: "user" },
    }));
    const { db } = createPractitionerAccessDb();
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db, { setRole }),
    }) as unknown as AdminClient;

    try {
      await client.admin.setRole({
        role: "user",
        userId: "admin-id",
      });
      throw new Error("Expected setRole to reject");
    } catch (error) {
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
    expect(setRole).not.toHaveBeenCalled();
  });

  test("setRole forwards demotion when another active admin exists", async () => {
    const setRole = mock(async () => ({
      user: { id: "admin-id", role: "user" },
    }));
    const { db } = createPractitionerAccessDb({
      adminRows: [
        { banned: false, id: "admin-id" },
        { banned: false, id: "other-admin" },
      ],
    });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db, { setRole }),
    }) as unknown as AdminClient;

    const result = await client.admin.setRole({
      role: "user",
      userId: "admin-id",
    });

    expect(result).toEqual({ user: { id: "admin-id", role: "user" } });
    expect(setRole).toHaveBeenCalledWith({
      body: { role: "user", userId: "admin-id" },
      headers,
    });
  });

  test("setRole skips the guard when the target is not an admin", async () => {
    const setRole = mock(async () => ({
      user: { id: "member-id", role: "user" },
    }));
    const { db } = createPractitionerAccessDb({ targetRole: "user" });
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db, { setRole }),
    }) as unknown as AdminClient;

    await client.admin.setRole({ role: "user", userId: "member-id" });

    expect(setRole).toHaveBeenCalledWith({
      body: { role: "user", userId: "member-id" },
      headers,
    });
  });

  test("removeUser rejects deleting the last active admin", async () => {
    const removeUser = mock(async () => ({ success: true }));
    const { db } = createPractitionerAccessDb();
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db, { removeUser }),
    }) as unknown as AdminClient;

    try {
      await client.admin.removeUser({ userId: "admin-id" });
      throw new Error("Expected removeUser to reject");
    } catch (error) {
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
    expect(removeUser).not.toHaveBeenCalled();
  });

  test("banUser rejects banning the last active admin", async () => {
    const banUser = mock(async () => ({
      user: { id: "admin-id", banned: true },
    }));
    const { db } = createPractitionerAccessDb();
    const client = createRouterClient(appRouter, {
      context: createPractitionerAccessContext(db, { banUser }),
    }) as unknown as AdminClient;

    try {
      await client.admin.banUser({ userId: "admin-id" });
      throw new Error("Expected banUser to reject");
    } catch (error) {
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
    expect(banUser).not.toHaveBeenCalled();
  });
});
