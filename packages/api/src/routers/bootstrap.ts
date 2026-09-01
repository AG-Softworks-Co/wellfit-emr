import { hashAuthPassword } from "@ibt-his-platform/auth";
import { account, user } from "@ibt-his-platform/db/schema/auth";
import {
  clinicalRole,
  userClinicalRole,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { count, eq } from "drizzle-orm";
import { z } from "zod";

import { publicProcedure } from "../index";
import { CLINICAL_ROLES } from "../security/permissions";
import { syncRbacMatrix } from "../security/rbac-sync";

const createFirstAdminInputSchema = z.object({
  email: z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
    z.email()
  ),
  name: z.preprocess(
    (value) => (typeof value === "string" ? value.trim() : value),
    z.string().min(2)
  ),
  password: z.string().min(8).max(128),
});

const bootstrapStatusOutputSchema = z.object({
  requiresBootstrap: z.boolean(),
});

const createFirstAdminOutputSchema = z.object({
  requiresBootstrap: z.literal(false),
  user: z.object({
    email: z.string(),
    id: z.string(),
    name: z.string(),
  }),
});

let bootstrapCreationInFlight = false;

function createId(prefix: string) {
  return `${prefix}:${crypto.randomUUID()}`;
}

async function hasAnyUsers(database: Pick<ContextDb, "select">) {
  const [row] = await database.select({ value: count() }).from(user);
  return (row?.value ?? 0) > 0;
}

type ContextDb = Parameters<typeof syncRbacMatrix>[0];

const statusProcedure = publicProcedure
  .output(bootstrapStatusOutputSchema)
  .handler(async ({ context }) => ({
    requiresBootstrap: !(await hasAnyUsers(context.db)),
  }));

const createFirstAdminProcedure = publicProcedure
  .input(createFirstAdminInputSchema)
  .output(createFirstAdminOutputSchema)
  .handler(async ({ context, input }) => {
    if (bootstrapCreationInFlight) {
      throw new ORPCError("FORBIDDEN", {
        message: "Initial administrator has already been configured.",
      });
    }

    bootstrapCreationInFlight = true;

    try {
      if (await hasAnyUsers(context.db)) {
        throw new ORPCError("FORBIDDEN", {
          message: "Initial administrator has already been configured.",
        });
      }

      await syncRbacMatrix(context.db);

      const passwordHash = await hashAuthPassword(input.password);
      const now = new Date();

      const created = await context.db.transaction(async (tx) => {
        if (await hasAnyUsers(tx)) {
          throw new ORPCError("FORBIDDEN", {
            message: "Initial administrator has already been configured.",
          });
        }

        const [securityAdminRole] = await tx
          .select({ id: clinicalRole.id })
          .from(clinicalRole)
          .where(eq(clinicalRole.code, CLINICAL_ROLES.SECURITY_ADMIN))
          .limit(1);

        if (!securityAdminRole) {
          throw new ORPCError("INTERNAL_SERVER_ERROR", {
            message: "Security administrator role is not available.",
          });
        }

        const userId = createId("user");

        await tx.insert(user).values({
          email: input.email,
          emailVerified: false,
          id: userId,
          name: input.name,
          role: "admin",
          twoFactorEnabled: false,
        });

        await tx.insert(account).values({
          accountId: userId,
          id: createId("account"),
          password: passwordHash,
          providerId: "credential",
          userId,
        });

        await tx.insert(userClinicalRole).values({
          effectiveFrom: now,
          id: createId("user-clinical-role"),
          roleId: securityAdminRole.id,
          siteId: null,
          userId,
        });

        return {
          email: input.email,
          id: userId,
          name: input.name,
        };
      });

      return {
        requiresBootstrap: false as const,
        user: created,
      };
    } finally {
      bootstrapCreationInFlight = false;
    }
  });

export interface BootstrapRouter extends Record<string, AnyRouter> {
  createFirstAdmin: typeof createFirstAdminProcedure;
  status: typeof statusProcedure;
}

export const bootstrapRouter: BootstrapRouter = {
  createFirstAdmin: createFirstAdminProcedure,
  status: statusProcedure,
};
