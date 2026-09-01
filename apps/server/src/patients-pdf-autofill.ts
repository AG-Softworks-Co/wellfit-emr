import { PERMISSIONS } from "@ibt-his-platform/api/security/permissions";
import { extractPatientAutofillFromPdf } from "@ibt-his-platform/api/services/patient-pdf-autofill";
import { db } from "@ibt-his-platform/db";
import type { Context } from "hono";

import {
  createHonoSecurityContext,
  isHonoResponse,
  recordHonoAudit,
  recordHonoAuthorizationSuccess,
  recordHonoSessionDenied,
  requireHonoAuthenticatedContext,
  requireHonoPermission,
} from "./security/hono-security";

const MAX_PATIENT_AUTOFILL_PDF_SIZE_BYTES = 20 * 1024 * 1024;
const PDF_MIME_TYPE = "application/pdf";

function getBaseMimeType(mimeType: string): string {
  return (mimeType.split(";")[0] ?? mimeType).trim().toLowerCase();
}

function inferMimeType(file: File): string {
  if (file.type) {
    return file.type;
  }
  return file.name.toLowerCase().endsWith(".pdf") ? PDF_MIME_TYPE : "";
}

export async function patientsPdfAutofillHandler(c: Context) {
  const preAuthContext = await createHonoSecurityContext(c, "pdf-autofill");
  const authContext = await requireHonoAuthenticatedContext(c, "pdf-autofill");
  if (isHonoResponse(authContext)) {
    recordHonoSessionDenied(preAuthContext, PERMISSIONS.PATIENTS_WRITE);
    return authContext;
  }

  const access = await requireHonoPermission(
    c,
    authContext,
    PERMISSIONS.PATIENTS_WRITE
  );
  if (isHonoResponse(access)) {
    return access;
  }

  let formData: FormData;
  try {
    formData = await c.req.formData();
  } catch {
    return c.json({ error: "Invalid form data" }, 400);
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "Missing or invalid file" }, 400);
  }

  const mimeType = inferMimeType(file);
  if (getBaseMimeType(mimeType) !== PDF_MIME_TYPE) {
    return c.json({ error: "Solo se admiten archivos PDF" }, 400);
  }
  if (file.size <= 0 || file.size > MAX_PATIENT_AUTOFILL_PDF_SIZE_BYTES) {
    return c.json({ error: "El PDF debe pesar entre 1 byte y 20 MB" }, 400);
  }

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await extractPatientAutofillFromPdf(db, bytes, mimeType, {
      fileName: file.name,
    });

    recordHonoAuthorizationSuccess(authContext, PERMISSIONS.PATIENTS_WRITE, {
      entityType: "patient",
    });

    return c.json(result, 200);
  } catch (error) {
    console.error("[patients-pdf-autofill] extraction failed", error);
    recordHonoAudit(authContext, {
      actionCode: PERMISSIONS.PATIENTS_WRITE,
      entityType: "patient",
      resultCode: "failed",
      reasonCode: "pdf_extraction_failed",
    });
    return c.json({ error: "No se pudo extraer información del PDF." }, 422);
  }
}
