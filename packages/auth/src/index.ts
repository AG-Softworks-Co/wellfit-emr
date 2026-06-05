import { createDb } from "@wellfit-emr/db";
// biome-ignore lint/performance/noNamespaceImport: Better Auth's Drizzle adapter expects the auth schema object.
import * as schema from "@wellfit-emr/db/schema/auth";
import { env } from "@wellfit-emr/env/server";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { hashPassword } from "better-auth/crypto";
import { admin, twoFactor } from "better-auth/plugins";

const APP_NAME = "WellFit EMR";

export function createAuth() {
  const db = createDb();

  return betterAuth({
    appName: APP_NAME,
    database: drizzleAdapter(db, {
      provider: "sqlite",

      schema,
    }),
    trustedOrigins: [env.CORS_ORIGIN],
    rateLimit: {
      enabled: env.AUTH_RATE_LIMIT_ENABLED,
      window: env.AUTH_RATE_LIMIT_WINDOW,
      max: env.AUTH_RATE_LIMIT_MAX,
      storage: "memory",
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      customSyntheticUser: ({ coreFields, additionalFields, id }) => ({
        ...coreFields,
        role: "user",
        banned: false,
        banReason: null,
        banExpires: null,
        twoFactorEnabled: false,
        ...additionalFields,
        id,
      }),
    },
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    advanced: {
      defaultCookieAttributes: {
        sameSite: "none",
        secure: true,
        httpOnly: true,
      },
    },
    plugins: [
      admin(),
      twoFactor({
        issuer: APP_NAME,
      }),
    ],
  });
}

export const auth = createAuth();

export const hashAuthPassword = hashPassword;
