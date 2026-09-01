import { ORPCError, os } from "@orpc/server";

import type { AuthenticatedContext, Context } from "./context";

export const o = os.$context<Context>();

export type { ActorAccessContext } from "./security/access-context";

export const publicProcedure = o;

const requireAuth = o.middleware(({ context, next }) => {
  if (!context.session?.user) {
    throw new ORPCError("UNAUTHORIZED");
  }
  return next({
    context: context as AuthenticatedContext,
  });
});

export const protectedProcedure = publicProcedure.use(requireAuth);

export type { MedicalAgentConfig, MedicalTools } from "./ai/agent";
export {
  createMedicalAgent,
  createMedicalTools,
  SYSTEM_PROMPT,
} from "./ai/agent";
