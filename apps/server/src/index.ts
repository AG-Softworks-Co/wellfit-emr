import { createContext } from "@ibt-his-platform/api/context";
import { appRouter } from "@ibt-his-platform/api/routers/index";
import { auth } from "@ibt-his-platform/auth";
import { env } from "@ibt-his-platform/env/server";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { OpenAPIReferencePlugin } from "@orpc/openapi/plugins";
import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { chatHandler } from "./chat";
import { patientDocumentsDownloadHandler } from "./patient-documents-download";
import { patientDocumentsUploadHandler } from "./patient-documents-upload";
import { patientsPdfAutofillHandler } from "./patients-pdf-autofill";

const app = new Hono();

app.use(logger());
app.use(
  "/*",
  cors({
    origin: env.CORS_ORIGIN,
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  })
);

app.on(["POST", "GET"], "/api/auth/*", (c) => auth.handler(c.req.raw));

app.post("/api/chat", chatHandler);

app.post("/api/patient-documents/upload", patientDocumentsUploadHandler);
app.post("/api/patients/extract-from-pdf", patientsPdfAutofillHandler);
app.get(
  "/api/patient-documents/:documentId/download",
  patientDocumentsDownloadHandler
);

export const apiHandler = new OpenAPIHandler(appRouter, {
  plugins: [
    new OpenAPIReferencePlugin({
      schemaConverters: [new ZodToJsonSchemaConverter()],
    }),
  ],
  interceptors: [
    onError((error) => {
      console.error(error);
    }),
  ],
});

export const rpcHandler = new RPCHandler(appRouter, {
  interceptors: [
    onError((error) => {
      console.error(error);
    }),
  ],
});

app.use("/*", async (c, next) => {
  const context = await createContext({ context: c });

  const rpcResult = await rpcHandler.handle(c.req.raw, {
    prefix: "/rpc",
    context,
  });

  if (rpcResult.matched) {
    return c.newResponse(
      rpcResult.response.body as
        | import("node:stream/web").ReadableStream
        | null,
      rpcResult.response
    );
  }

  const apiResult = await apiHandler.handle(c.req.raw, {
    prefix: "/api-reference",
    context,
  });

  if (apiResult.matched) {
    return c.newResponse(
      apiResult.response.body as
        | import("node:stream/web").ReadableStream
        | null,
      apiResult.response
    );
  }

  await next();
});

app.get("/", (c) => c.text("OK"));

export default {
  fetch: app.fetch,
  idleTimeout: 120,
  port: 3004,
};
