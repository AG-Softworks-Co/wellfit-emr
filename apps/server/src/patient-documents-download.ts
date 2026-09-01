import { PERMISSIONS } from "@ibt-his-platform/api/security/permissions";
import { createStorageService } from "@ibt-his-platform/api/services/storage";
import type { Context } from "hono";

import {
  createHonoSecurityContext,
  isHonoResponse,
  recordHonoAudit,
  recordHonoAuthorizationSuccess,
  recordHonoSessionDenied,
  requireHonoAuthenticatedContext,
  requireHonoPatientDocumentDownload,
} from "./security/hono-security";

export async function patientDocumentsDownloadHandler(
  c: Context
): Promise<Response> {
  const preAuthContext = await createHonoSecurityContext(c, "download");
  const authContext = await requireHonoAuthenticatedContext(c, "download");
  if (isHonoResponse(authContext)) {
    recordHonoSessionDenied(preAuthContext, PERMISSIONS.ATTACHMENTS_DOWNLOAD);
    return authContext;
  }

  const documentId = c.req.param("documentId");
  if (!documentId) {
    return c.json({ error: "Missing documentId" }, 400);
  }

  const access = await requireHonoPatientDocumentDownload(
    c,
    authContext,
    documentId
  );
  if (isHonoResponse(access)) {
    return access;
  }

  const doc = access.document;
  const storage = createStorageService();
  let bytes: Uint8Array;
  try {
    bytes = await storage.get(doc.storageKey);
  } catch (error) {
    console.error(
      `[patient-documents-download] failed to get storage object ${doc.storageKey}`,
      error
    );
    recordHonoAudit(authContext, {
      actionCode: access.permission,
      entityType: "patient_document",
      entityId: doc.id,
      patientId: doc.patientId,
      resultCode: "failed",
      reasonCode: "storage_read_failed",
    });
    return c.json({ error: "Failed to retrieve file from storage" }, 500);
  }

  recordHonoAuthorizationSuccess(authContext, access.permission, {
    entityType: "patient_document",
    entityId: doc.id,
    patientId: doc.patientId,
  });

  const fallbackName =
    doc.originalFileName.replace(/[^\w.-]/g, "_").slice(0, 200) ||
    "documento-adjunto";
  const encodedName = encodeURIComponent(doc.originalFileName);

  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": doc.mimeType,
      "Content-Disposition": `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodedName}`,
      "Content-Length": String(bytes.length),
    },
  });
}
