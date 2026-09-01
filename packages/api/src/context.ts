import { auth } from "@ibt-his-platform/auth";
import { db } from "@ibt-his-platform/db";
import { env } from "@ibt-his-platform/env/server";
import type { Context as HonoContext } from "hono";

import type {
  AccessChannel,
  ActorAccessContext,
} from "./security/access-context";
import { resolveClientIpFromHeaders } from "./security/access-context";

export type Auth = typeof auth;
export type Db = typeof db;

export interface CreateContextOptions {
  accessChannel?: AccessChannel;
  clientIp?: string;
  context: HonoContext;
  trustProxy?: boolean;
  userAgent?: string;
}

export async function createContext({
  context,
  accessChannel = "orpc",
  clientIp,
  userAgent,
  trustProxy = env.TRUST_PROXY,
}: CreateContextOptions) {
  const headers = context.req.raw.headers;
  const session = await auth.api.getSession({
    headers,
  });

  return {
    auth,
    db,
    headers,
    session,
    accessChannel,
    clientIp:
      clientIp ??
      resolveClientIpFromHeaders(headers, { trustProxy }) ??
      undefined,
    userAgent: userAgent ?? headers.get("user-agent") ?? undefined,
    trustProxy,
  };
}

export type Context = Awaited<ReturnType<typeof createContext>> & {
  /** Injected in tests; production resolves via `getActorAccessContext`. */
  actor?: ActorAccessContext;
};

/** Context after `protectedProcedure` auth middleware (session guaranteed). */
export type AuthenticatedContext = Context & {
  session: NonNullable<Context["session"]>;
};
