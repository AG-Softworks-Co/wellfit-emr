import { z } from "zod";

import { protectedProcedure } from "../index";
import { getActorAccessContext } from "../security/access-context";
import { hasTwoFactorEnabled, userRequiresMfa } from "../security/mfa-policy";

const getMyAccessOutputSchema = z.object({
  permissions: z.array(z.string()),
  clinicalRoleCodes: z.array(z.string()),
  practitionerId: z.string().nullable(),
  /**
   * Sedes a las que el usuario esta asignado.
   *
   * Vacio con `organizationWideSites` en `true` significa **todas las de la
   * organizacion**, que es distinto de no tener ninguna. La pantalla lo
   * necesita para no obligar a elegir sede a quien solo trabaja en una.
   */
  siteIds: z.array(z.string()),
  organizationWideSites: z.boolean(),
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

    const organizationWideSites = actor?.siteScope.kind === "organization-wide";

    return {
      permissions,
      clinicalRoleCodes,
      practitionerId: actor?.practitionerId ?? null,
      siteIds:
        actor && actor.siteScope.kind === "sites"
          ? [...actor.siteScope.siteIds]
          : [],
      organizationWideSites,
      twoFactorEnabled,
      requiresMfaEnrollment,
    };
  });

export const securityRouter = {
  getMyAccess: getMyAccessProcedure,
};

export type SecurityRouter = typeof securityRouter;
