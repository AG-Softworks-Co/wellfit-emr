import { z } from "zod";

import { protectedProcedure } from "../index";
import { getActorAccessContext } from "../security/access-context";
import {
  hasTwoFactorEnabled,
  userRequiresMfa,
} from "../security/mfa-policy";

const getMyAccessOutputSchema = z.object({
  permissions: z.array(z.string()),
  clinicalRoleCodes: z.array(z.string()),
  twoFactorEnabled: z.boolean(),
  requiresMfaEnrollment: z.boolean(),
});

const getMyAccessProcedure = protectedProcedure
  .output(getMyAccessOutputSchema)
  .handler(async ({ context }) => {
    const actor = await getActorAccessContext(context);
    const permissions = actor
      ? [...actor.permissions].sort((a, b) => a.localeCompare(b))
      : [];
    const clinicalRoleCodes = [...(actor?.clinicalRoleCodes ?? [])];
    const twoFactorEnabled = hasTwoFactorEnabled(context.session.user);
    const requiresMfaEnrollment =
      (await userRequiresMfa(context)) && !twoFactorEnabled;

    return {
      permissions,
      clinicalRoleCodes,
      twoFactorEnabled,
      requiresMfaEnrollment,
    };
  });

export const securityRouter = {
  getMyAccess: getMyAccessProcedure,
};

export type SecurityRouter = typeof securityRouter;
