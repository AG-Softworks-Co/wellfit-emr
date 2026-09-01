import { user } from "@ibt-his-platform/db/schema/auth";
import {
  clinicalRole,
  practitioner,
  site,
  userClinicalRole,
  userPractitionerLink,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import type { Context } from "../context";
import { protectedProcedure } from "../index";
import { recordAuthorizationSuccess } from "../security/audit";
import {
  recordImpersonationEnd,
  recordImpersonationStart,
  requireActiveImpersonationSession,
} from "../security/impersonation";
import { requireMfaForPrivilegedAction } from "../security/mfa-policy";
import { PERMISSIONS } from "../security/permissions";
import { adminProcedure, permissionProcedure } from "../security/procedures";

const roleValueSchema = z.enum(["admin", "user"]);
const roleSchema = z.union([roleValueSchema, z.array(roleValueSchema)]);
const userPermissionSchema = z.enum([
  "create",
  "list",
  "set-role",
  "ban",
  "impersonate",
  "impersonate-admins",
  "delete",
  "set-password",
  "get",
  "update",
]);
const sessionPermissionSchema = z.enum(["list", "revoke", "delete"]);
const permissionsSchema = z.object({
  user: z.array(userPermissionSchema).optional(),
  session: z.array(sessionPermissionSchema).optional(),
});

const createUserSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
  name: z.string().min(1),
  role: roleSchema.optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

const listUsersSchema = z.object({
  searchValue: z.string().optional(),
  searchField: z.enum(["email", "name"]).optional(),
  searchOperator: z.enum(["contains", "starts_with", "ends_with"]).optional(),
  limit: z.union([z.string(), z.number()]).optional(),
  offset: z.union([z.string(), z.number()]).optional(),
  sortBy: z.string().optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
  filterField: z.string().optional(),
  filterValue: z
    .union([
      z.string(),
      z.number(),
      z.boolean(),
      z.array(z.string()),
      z.array(z.number()),
    ])
    .optional(),
  filterOperator: z
    .enum([
      "eq",
      "ne",
      "lt",
      "lte",
      "gt",
      "gte",
      "in",
      "not_in",
      "contains",
      "starts_with",
      "ends_with",
    ])
    .optional(),
});

const getUserSchema = z.object({
  id: z.string().min(1),
});

const setRoleSchema = z.object({
  userId: z.string().min(1),
  role: roleSchema,
});

const setUserPasswordSchema = z.object({
  newPassword: z.string().min(1),
  userId: z.string().min(1),
});

const updateUserSchema = z.object({
  userId: z.string().min(1),
  data: z.record(z.string(), z.unknown()),
});

const banUserSchema = z.object({
  userId: z.string().min(1),
  banReason: z.string().optional(),
  banExpiresIn: z.number().optional(),
});

const userIdSchema = z.object({
  userId: z.string().min(1),
});

const revokeUserSessionSchema = z.object({
  sessionToken: z.string().min(1),
});

const practitionerIdSchema = z.object({
  practitionerId: z.string().min(1),
});

const linkPractitionerUserSchema = practitionerIdSchema.extend({
  userId: z.string().min(1),
});

const assignClinicalRoleSchema = z.object({
  roleCode: z.string().min(1),
  siteId: z.string().min(1).nullable().optional(),
  userId: z.string().min(1),
});

const removeClinicalRoleSchema = z.object({
  roleCode: z.string().min(1),
  userId: z.string().min(1),
});

const listUserPractitionerLinksSchema = z.object({
  userIds: z.array(z.string().min(1)).max(200),
});

const practitionerLinkSchema = z.object({
  email: z.string(),
  effectiveFrom: z.date(),
  linkType: z.string(),
  name: z.string(),
  userId: z.string(),
});

type PractitionerLink = z.infer<typeof practitionerLinkSchema>;

const clinicalRoleAssignmentSchema = z.object({
  effectiveFrom: z.date(),
  effectiveTo: z.date().nullable(),
  id: z.string(),
  roleCode: z.string(),
  roleName: z.string(),
  siteId: z.string().nullable(),
  userId: z.string(),
});

type ClinicalRoleAssignment = z.infer<typeof clinicalRoleAssignmentSchema>;

const clinicalRoleOptionSchema = z.object({
  code: z.string(),
  name: z.string(),
});

const getPractitionerAccessResponseSchema = z.object({
  clinicalRoles: z.array(clinicalRoleAssignmentSchema),
  links: z.array(practitionerLinkSchema),
});

type PractitionerAccess = z.infer<typeof getPractitionerAccessResponseSchema>;

const userPractitionerLinkSummarySchema = z.object({
  practitionerId: z.string(),
  practitionerName: z.string(),
  userId: z.string(),
});

const hasPermissionSchema = z
  .object({
    userId: z.string().min(1).optional(),
    role: roleValueSchema.optional(),
  })
  .and(
    z.union([
      z.object({
        permission: permissionsSchema,
        permissions: z.undefined().optional(),
      }),
      z.object({
        permission: z.undefined().optional(),
        permissions: permissionsSchema,
      }),
    ])
  );

const userResponseSchema = z.object({
  user: z.unknown(),
});
const listUsersResponseSchema = z.object({
  users: z.array(z.unknown()),
  total: z.number(),
});
const sessionResponseSchema = z.object({
  session: z.unknown(),
  user: z.unknown(),
});
const sessionsResponseSchema = z.object({
  sessions: z.array(z.unknown()),
});
const successResponseSchema = z.object({
  success: z.boolean(),
});
const statusResponseSchema = z.object({
  status: z.boolean(),
});
const permissionResponseSchema = z.object({
  error: z.null(),
  success: z.boolean(),
});

type UserResponse = z.infer<typeof userResponseSchema>;
type ListUsersResponse = z.infer<typeof listUsersResponseSchema>;
type SessionResponse = z.infer<typeof sessionResponseSchema>;
type SessionsResponse = z.infer<typeof sessionsResponseSchema>;
type SuccessResponse = z.infer<typeof successResponseSchema>;
type StatusResponse = z.infer<typeof statusResponseSchema>;
type PermissionResponse = z.infer<typeof permissionResponseSchema>;

const createUserProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_MANAGE)
  .input(createUserSchema)
  .output(userResponseSchema)
  .handler(async ({ context, input }): Promise<UserResponse> => {
    const result = await context.auth.api.createUser({
      body: input,
      headers: context.headers,
    });
    return result;
  });

const listUsersProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_READ)
  .input(listUsersSchema.optional().default({}))
  .output(listUsersResponseSchema)
  .handler(async ({ context, input }): Promise<ListUsersResponse> => {
    const result = await context.auth.api.listUsers({
      query: input,
      headers: context.headers,
    });
    return result;
  });

const getUserProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_READ)
  .input(getUserSchema)
  .output(z.unknown())
  .handler(({ context, input }) =>
    context.auth.api.getUser({
      query: input,
      headers: context.headers,
    })
  );

const setRoleProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_MANAGE)
  .input(setRoleSchema)
  .output(userResponseSchema)
  .handler(async ({ context, input }): Promise<UserResponse> => {
    const nextRoles = Array.isArray(input.role) ? input.role : [input.role];
    if (!nextRoles.includes("admin")) {
      await ensureNotLastActiveAdmin(context.db, input.userId);
    }

    const result = await context.auth.api.setRole({
      body: input,
      headers: context.headers,
    });
    return result;
  });

const setUserPasswordProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_MANAGE)
  .input(setUserPasswordSchema)
  .output(statusResponseSchema)
  .handler(async ({ context, input }): Promise<StatusResponse> => {
    const result = await context.auth.api.setUserPassword({
      body: input,
      headers: context.headers,
    });
    return result;
  });

const updateUserProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_MANAGE)
  .input(updateUserSchema)
  .output(z.unknown())
  .handler(async ({ context, input }) => {
    const nextRole = input.data.role;
    if (typeof nextRole === "string") {
      const nextRoles = nextRole.split(",").map((code) => code.trim());
      if (!nextRoles.includes("admin")) {
        await ensureNotLastActiveAdmin(context.db, input.userId);
      }
    }

    return context.auth.api.updateUser({
      body: input,
      headers: context.headers,
    });
  });

const banUserProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_MANAGE)
  .input(banUserSchema)
  .output(userResponseSchema)
  .handler(async ({ context, input }): Promise<UserResponse> => {
    await ensureNotLastActiveAdmin(context.db, input.userId);

    const result = await context.auth.api.banUser({
      body: input,
      headers: context.headers,
    });
    return result;
  });

const unbanUserProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_MANAGE)
  .input(userIdSchema)
  .output(userResponseSchema)
  .handler(async ({ context, input }): Promise<UserResponse> => {
    const result = await context.auth.api.unbanUser({
      body: input,
      headers: context.headers,
    });
    return result;
  });

const listUserSessionsProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_MANAGE)
  .input(userIdSchema)
  .output(sessionsResponseSchema)
  .handler(async ({ context, input }): Promise<SessionsResponse> => {
    const result = await context.auth.api.listUserSessions({
      body: input,
      headers: context.headers,
    });
    return result;
  });

const revokeUserSessionProcedure = adminProcedure(
  PERMISSIONS.ADMIN_USERS_MANAGE
)
  .input(revokeUserSessionSchema)
  .output(successResponseSchema)
  .handler(async ({ context, input }): Promise<SuccessResponse> => {
    const result = await context.auth.api.revokeUserSession({
      body: input,
      headers: context.headers,
    });
    return result;
  });

const revokeUserSessionsProcedure = adminProcedure(
  PERMISSIONS.ADMIN_USERS_MANAGE
)
  .input(userIdSchema)
  .output(successResponseSchema)
  .handler(async ({ context, input }): Promise<SuccessResponse> => {
    const result = await context.auth.api.revokeUserSessions({
      body: input,
      headers: context.headers,
    });
    return result;
  });

const impersonateUserProcedure = permissionProcedure(
  PERMISSIONS.SUPPORT_IMPERSONATE
)
  .input(userIdSchema)
  .output(sessionResponseSchema)
  .handler(async ({ context, input }): Promise<SessionResponse> => {
    await requireMfaForPrivilegedAction(context, {
      permission: PERMISSIONS.SUPPORT_IMPERSONATE,
    });

    const result = await context.auth.api.impersonateUser({
      body: input,
      headers: context.headers,
    });

    recordImpersonationStart(context, input.userId);
    return result;
  });

const stopImpersonatingProcedure = protectedProcedure
  .output(sessionResponseSchema)
  .handler(async ({ context }): Promise<SessionResponse> => {
    const activeImpersonation = requireActiveImpersonationSession(context);

    const result = await context.auth.api.stopImpersonating({
      headers: context.headers,
    });

    recordImpersonationEnd(context, activeImpersonation);
    return result;
  });

const removeUserProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_MANAGE)
  .input(userIdSchema)
  .output(successResponseSchema)
  .handler(async ({ context, input }): Promise<SuccessResponse> => {
    await ensureNotLastActiveAdmin(context.db, input.userId);

    const result = await context.auth.api.removeUser({
      body: input,
      headers: context.headers,
    });
    return result;
  });

const hasPermissionProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_READ)
  .input(hasPermissionSchema)
  .output(permissionResponseSchema)
  .handler(async ({ context, input }): Promise<PermissionResponse> => {
    const permissions = input.permissions ?? input.permission;

    const result = await context.auth.api.userHasPermission({
      body: {
        permissions,
        role: input.role,
        userId: input.userId,
      },
      headers: context.headers,
    });
    return result;
  });

async function requireUserExists(
  db: Context["db"],
  userId: string
): Promise<void> {
  const rows = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  if (!rows[0]) {
    throw new ORPCError("NOT_FOUND", { message: "User not found." });
  }
}

function roleCodesIncludeAdmin(role: string | null | undefined): boolean {
  return (role ?? "")
    .split(",")
    .map((code) => code.trim())
    .includes("admin");
}

/**
 * Rejects demoting, removing or banning the last active admin (account softlock).
 * Target must currently be an admin; otherwise the operation is not a demotion.
 */
async function ensureNotLastActiveAdmin(
  db: Context["db"],
  userId: string
): Promise<void> {
  const targetRows = await db
    .select({ banned: user.banned, role: user.role })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  const target = targetRows[0];
  if (!target) {
    return;
  }
  if (!roleCodesIncludeAdmin(target.role)) {
    return;
  }

  const adminRows = await db
    .select({ banned: user.banned, id: user.id })
    .from(user)
    .where(eq(user.role, "admin"));
  const otherActiveAdmins = adminRows.filter(
    (admin) => admin.id !== userId && !admin.banned
  );
  if (otherActiveAdmins.length === 0) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "No se puede quitar, degradar o banear al último administrador activo.",
    });
  }
}

async function requireClinicalRoleByCode(
  db: Context["db"],
  roleCode: string
): Promise<{ code: string; id: string; name: string }> {
  const rows = await db
    .select({
      code: clinicalRole.code,
      id: clinicalRole.id,
      name: clinicalRole.name,
    })
    .from(clinicalRole)
    .where(eq(clinicalRole.code, roleCode))
    .limit(1);
  if (!rows[0]) {
    throw new ORPCError("NOT_FOUND", { message: "Clinical role not found." });
  }
  return rows[0];
}

const getPractitionerAccessProcedure = adminProcedure(
  PERMISSIONS.ADMIN_USERS_READ
)
  .input(practitionerIdSchema)
  .output(getPractitionerAccessResponseSchema)
  .handler(async ({ context, input }): Promise<PractitionerAccess> => {
    const links = await context.db
      .select({
        email: user.email,
        effectiveFrom: userPractitionerLink.effectiveFrom,
        linkType: userPractitionerLink.linkType,
        name: user.name,
        userId: userPractitionerLink.userId,
      })
      .from(userPractitionerLink)
      .innerJoin(user, eq(user.id, userPractitionerLink.userId))
      .where(
        and(
          eq(userPractitionerLink.practitionerId, input.practitionerId),
          isNull(userPractitionerLink.effectiveTo)
        )
      )
      .orderBy(desc(userPractitionerLink.effectiveFrom));

    const userIds = links.map((link) => link.userId);
    const clinicalRoles =
      userIds.length > 0
        ? await context.db
            .select({
              effectiveFrom: userClinicalRole.effectiveFrom,
              effectiveTo: userClinicalRole.effectiveTo,
              id: userClinicalRole.id,
              roleCode: clinicalRole.code,
              roleName: clinicalRole.name,
              siteId: userClinicalRole.siteId,
              userId: userClinicalRole.userId,
            })
            .from(userClinicalRole)
            .innerJoin(
              clinicalRole,
              eq(clinicalRole.id, userClinicalRole.roleId)
            )
            .where(
              and(
                inArray(userClinicalRole.userId, userIds),
                isNull(userClinicalRole.effectiveTo)
              )
            )
            .orderBy(desc(userClinicalRole.effectiveFrom))
        : [];

    return { clinicalRoles, links };
  });

const linkPractitionerUserProcedure = adminProcedure(
  PERMISSIONS.ADMIN_USERS_MANAGE
)
  .input(linkPractitionerUserSchema)
  .output(practitionerLinkSchema)
  .handler(async ({ context, input }): Promise<PractitionerLink> => {
    const now = new Date();

    const practitionerRows = await context.db
      .select({ id: practitioner.id })
      .from(practitioner)
      .where(eq(practitioner.id, input.practitionerId))
      .limit(1);
    if (!practitionerRows[0]) {
      throw new ORPCError("NOT_FOUND", { message: "Practitioner not found." });
    }

    const userRows = await context.db
      .select({ email: user.email, id: user.id, name: user.name })
      .from(user)
      .where(eq(user.id, input.userId))
      .limit(1);
    const linkedUser = userRows[0];
    if (!linkedUser) {
      throw new ORPCError("NOT_FOUND", { message: "User not found." });
    }

    const existing = await context.db
      .select({ id: userPractitionerLink.id })
      .from(userPractitionerLink)
      .where(
        and(
          eq(userPractitionerLink.userId, input.userId),
          eq(userPractitionerLink.practitionerId, input.practitionerId),
          isNull(userPractitionerLink.effectiveTo)
        )
      )
      .limit(1);
    if (existing[0]) {
      throw new ORPCError("BAD_REQUEST", {
        message: "User is already linked to this practitioner.",
      });
    }

    await context.db.insert(userPractitionerLink).values({
      effectiveFrom: now,
      id: crypto.randomUUID(),
      linkType: "primary",
      practitionerId: input.practitionerId,
      userId: input.userId,
    });

    recordAuthorizationSuccess(context, PERMISSIONS.ADMIN_USERS_MANAGE, {
      entityId: input.practitionerId,
      entityType: "user_practitioner_link",
    });

    return {
      email: linkedUser.email,
      effectiveFrom: now,
      linkType: "primary",
      name: linkedUser.name,
      userId: linkedUser.id,
    };
  });

const unlinkPractitionerUserProcedure = adminProcedure(
  PERMISSIONS.ADMIN_USERS_MANAGE
)
  .input(linkPractitionerUserSchema)
  .output(z.object({ success: z.boolean() }))
  .handler(async ({ context, input }): Promise<{ success: boolean }> => {
    const now = new Date();

    const active = await context.db
      .select({ id: userPractitionerLink.id })
      .from(userPractitionerLink)
      .where(
        and(
          eq(userPractitionerLink.userId, input.userId),
          eq(userPractitionerLink.practitionerId, input.practitionerId),
          isNull(userPractitionerLink.effectiveTo)
        )
      )
      .limit(1);
    if (!active[0]) {
      throw new ORPCError("NOT_FOUND", {
        message: "No active link between this user and practitioner.",
      });
    }

    await context.db
      .update(userPractitionerLink)
      .set({ effectiveTo: now })
      .where(
        and(
          eq(userPractitionerLink.userId, input.userId),
          eq(userPractitionerLink.practitionerId, input.practitionerId),
          isNull(userPractitionerLink.effectiveTo)
        )
      );

    recordAuthorizationSuccess(context, PERMISSIONS.ADMIN_USERS_MANAGE, {
      entityId: input.practitionerId,
      entityType: "user_practitioner_link",
    });

    return { success: true };
  });

const listClinicalRolesProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_READ)
  .output(z.object({ roles: z.array(clinicalRoleOptionSchema) }))
  .handler(
    async ({
      context,
    }): Promise<{ roles: Array<{ code: string; name: string }> }> => {
      const roles = await context.db
        .select({ code: clinicalRole.code, name: clinicalRole.name })
        .from(clinicalRole)
        .orderBy(asc(clinicalRole.name));
      return { roles };
    }
  );

const assignClinicalRoleProcedure = adminProcedure(
  PERMISSIONS.ADMIN_USERS_MANAGE
)
  .input(assignClinicalRoleSchema)
  .output(clinicalRoleAssignmentSchema)
  .handler(async ({ context, input }): Promise<ClinicalRoleAssignment> => {
    const now = new Date();
    const siteId = input.siteId ?? null;

    await requireUserExists(context.db, input.userId);
    const role = await requireClinicalRoleByCode(context.db, input.roleCode);

    if (siteId) {
      const siteRows = await context.db
        .select({ id: site.id })
        .from(site)
        .where(eq(site.id, siteId))
        .limit(1);
      if (!siteRows[0]) {
        throw new ORPCError("NOT_FOUND", { message: "Site not found." });
      }
    }

    const duplicateWhere = siteId
      ? and(
          eq(userClinicalRole.userId, input.userId),
          eq(userClinicalRole.roleId, role.id),
          eq(userClinicalRole.siteId, siteId),
          isNull(userClinicalRole.effectiveTo)
        )
      : and(
          eq(userClinicalRole.userId, input.userId),
          eq(userClinicalRole.roleId, role.id),
          isNull(userClinicalRole.siteId),
          isNull(userClinicalRole.effectiveTo)
        );
    const duplicates = await context.db
      .select({ id: userClinicalRole.id })
      .from(userClinicalRole)
      .where(duplicateWhere)
      .limit(1);
    if (duplicates[0]) {
      throw new ORPCError("BAD_REQUEST", {
        message: "This clinical role is already active for the user.",
      });
    }

    await context.db.insert(userClinicalRole).values({
      effectiveFrom: now,
      effectiveTo: null,
      id: crypto.randomUUID(),
      roleId: role.id,
      siteId,
      userId: input.userId,
    });

    recordAuthorizationSuccess(context, PERMISSIONS.ADMIN_USERS_MANAGE, {
      entityId: role.id,
      entityType: "user_clinical_role",
    });

    return {
      effectiveFrom: now,
      effectiveTo: null,
      id: crypto.randomUUID(),
      roleCode: role.code,
      roleName: role.name,
      siteId,
      userId: input.userId,
    };
  });

const removeClinicalRoleProcedure = adminProcedure(
  PERMISSIONS.ADMIN_USERS_MANAGE
)
  .input(removeClinicalRoleSchema)
  .output(z.object({ success: z.boolean() }))
  .handler(async ({ context, input }): Promise<{ success: boolean }> => {
    const now = new Date();

    const role = await requireClinicalRoleByCode(context.db, input.roleCode);

    const activeWhere = and(
      eq(userClinicalRole.userId, input.userId),
      eq(userClinicalRole.roleId, role.id),
      isNull(userClinicalRole.effectiveTo)
    );
    const active = await context.db
      .select({ id: userClinicalRole.id })
      .from(userClinicalRole)
      .where(activeWhere)
      .limit(1);
    if (!active[0]) {
      throw new ORPCError("NOT_FOUND", {
        message: "No active assignment for this clinical role.",
      });
    }

    await context.db
      .update(userClinicalRole)
      .set({ effectiveTo: now })
      .where(activeWhere);

    recordAuthorizationSuccess(context, PERMISSIONS.ADMIN_USERS_MANAGE, {
      entityId: role.id,
      entityType: "user_clinical_role",
    });

    return { success: true };
  });

const listUserPractitionerLinksProcedure = adminProcedure(
  PERMISSIONS.ADMIN_USERS_READ
)
  .input(listUserPractitionerLinksSchema)
  .output(z.object({ links: z.array(userPractitionerLinkSummarySchema) }))
  .handler(async ({ context, input }) => {
    if (input.userIds.length === 0) {
      return { links: [] };
    }

    const links = await context.db
      .select({
        practitionerId: userPractitionerLink.practitionerId,
        practitionerName: practitioner.fullName,
        userId: userPractitionerLink.userId,
      })
      .from(userPractitionerLink)
      .innerJoin(
        practitioner,
        eq(practitioner.id, userPractitionerLink.practitionerId)
      )
      .where(
        and(
          inArray(userPractitionerLink.userId, input.userIds),
          isNull(userPractitionerLink.effectiveTo)
        )
      );
    return { links };
  });

export interface AdminRouter extends Record<string, AnyRouter> {
  assignClinicalRole: typeof assignClinicalRoleProcedure;
  banUser: typeof banUserProcedure;
  createUser: typeof createUserProcedure;
  getPractitionerAccess: typeof getPractitionerAccessProcedure;
  getUser: typeof getUserProcedure;
  hasPermission: typeof hasPermissionProcedure;
  impersonateUser: typeof impersonateUserProcedure;
  linkPractitionerUser: typeof linkPractitionerUserProcedure;
  listClinicalRoles: typeof listClinicalRolesProcedure;
  listUserPractitionerLinks: typeof listUserPractitionerLinksProcedure;
  listUserSessions: typeof listUserSessionsProcedure;
  listUsers: typeof listUsersProcedure;
  removeClinicalRole: typeof removeClinicalRoleProcedure;
  removeUser: typeof removeUserProcedure;
  revokeUserSession: typeof revokeUserSessionProcedure;
  revokeUserSessions: typeof revokeUserSessionsProcedure;
  setRole: typeof setRoleProcedure;
  setUserPassword: typeof setUserPasswordProcedure;
  stopImpersonating: typeof stopImpersonatingProcedure;
  unbanUser: typeof unbanUserProcedure;
  unlinkPractitionerUser: typeof unlinkPractitionerUserProcedure;
  updateUser: typeof updateUserProcedure;
}

export const adminRouter: AdminRouter = {
  assignClinicalRole: assignClinicalRoleProcedure,
  banUser: banUserProcedure,
  createUser: createUserProcedure,
  getPractitionerAccess: getPractitionerAccessProcedure,
  getUser: getUserProcedure,
  hasPermission: hasPermissionProcedure,
  impersonateUser: impersonateUserProcedure,
  linkPractitionerUser: linkPractitionerUserProcedure,
  listClinicalRoles: listClinicalRolesProcedure,
  listUserPractitionerLinks: listUserPractitionerLinksProcedure,
  listUserSessions: listUserSessionsProcedure,
  listUsers: listUsersProcedure,
  removeClinicalRole: removeClinicalRoleProcedure,
  removeUser: removeUserProcedure,
  revokeUserSession: revokeUserSessionProcedure,
  revokeUserSessions: revokeUserSessionsProcedure,
  setRole: setRoleProcedure,
  setUserPassword: setUserPasswordProcedure,
  stopImpersonating: stopImpersonatingProcedure,
  unlinkPractitionerUser: unlinkPractitionerUserProcedure,
  unbanUser: unbanUserProcedure,
  updateUser: updateUserProcedure,
};
