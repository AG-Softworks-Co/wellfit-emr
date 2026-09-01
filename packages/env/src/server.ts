import "dotenv/config";
import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  server: {
    DATABASE_URL: z.string().min(1),
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.url(),
    CORS_ORIGIN: z.url(),
    NODE_ENV: z
      .enum(["development", "production", "test"])
      .default("development"),
    GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1),
    FIREWORKS_API_KEY: z.string().min(1),
    S3_ENDPOINT: z.url(),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_BUCKET: z.string().min(1),
    S3_REGION: z.string().min(1).default("us-east-1"),
    /** When true, honor X-Forwarded-For for client IP (only behind a trusted reverse proxy). */
    TRUST_PROXY: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    /** Better Auth global rate limit (requests per window per key). */
    AUTH_RATE_LIMIT_ENABLED: z
      .enum(["true", "false"])
      .default("true")
      .transform((value) => value === "true"),
    AUTH_RATE_LIMIT_WINDOW: z.coerce.number().int().min(1).default(60),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(100),
    /**
     * Proveedor de transporte para la bandeja de avisos. Sin valor (o vacío),
     * los avisos quedan `pending` para llamada del mostrador — el despachador
     * nunca marca "enviado" sin transporte real.
     */
    NOTIFICATIONS_TRANSPORT: z.string().min(1).optional(),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
});
