import { describe, expect, spyOn, test } from "bun:test";
import type {
  AuthenticatedContext,
  Context,
} from "@ibt-his-platform/api/context";
import * as auditModule from "@ibt-his-platform/api/security/audit";
import * as authorizeModule from "@ibt-his-platform/api/security/authorize";
import { actorFromRoleMatrix } from "@ibt-his-platform/api/security/authorize";
import {
  CLINICAL_ROLES,
  PERMISSIONS,
} from "@ibt-his-platform/api/security/permissions";
import { ORPCError } from "@orpc/server";
import type { Context as HonoContext } from "hono";
import { z } from "zod";
import * as honoSecurity from "./hono-security";

const CHAT_REQUIRES_PATIENT_MESSAGE =
  "Seleccione un paciente para usar el asistente clínico.";

const chatPatientSchema = z.object({
  selectedPatientId: z.string().min(1, CHAT_REQUIRES_PATIENT_MESSAGE),
});

function createMockHono(): HonoContext {
  return {
    json: (body: unknown, status: number) => Response.json(body, { status }),
  } as HonoContext;
}

function createAuthenticatedContext(): Context & {
  session: NonNullable<Context["session"]>;
} {
  return {
    auth: { api: {} },
    db: {} as Context["db"],
    headers: new Headers(),
    session: {
      user: {
        id: "user-1",
        email: "clinician@example.com",
        name: "Clinician",
      },
    },
    accessChannel: "ai-chat",
  } as Context & { session: NonNullable<Context["session"]> };
}

describe("mapAuthorizeErrorToResponse", () => {
  test("maps ORPC auth errors to JSON responses", async () => {
    const c = createMockHono();

    const unauthorized = honoSecurity.mapAuthorizeErrorToResponse(
      c,
      new ORPCError("UNAUTHORIZED")
    );
    expect(unauthorized?.status).toBe(401);
    expect(await unauthorized?.json()).toEqual({ error: "Unauthorized" });

    const forbidden = honoSecurity.mapAuthorizeErrorToResponse(
      c,
      new ORPCError("FORBIDDEN", { message: "Access denied." })
    );
    expect(forbidden?.status).toBe(403);
    expect(await forbidden?.json()).toEqual({ error: "Access denied." });

    const notFound = honoSecurity.mapAuthorizeErrorToResponse(
      c,
      new ORPCError("NOT_FOUND", { message: "Document not found." })
    );
    expect(notFound?.status).toBe(404);
    expect(await notFound?.json()).toEqual({ error: "Document not found." });

    expect(
      honoSecurity.mapAuthorizeErrorToResponse(c, new Error("boom"))
    ).toBeNull();
  });
});

describe("recordHonoSessionDenied", () => {
  test("records unauthenticated audit events for catalog permissions", () => {
    const recordAudit = spyOn(
      auditModule,
      "recordAuditEventSafe"
    ).mockImplementation(() => undefined);
    const context = createAuthenticatedContext();

    honoSecurity.recordHonoSessionDenied(context, PERMISSIONS.PATIENTS_READ);

    expect(recordAudit).toHaveBeenCalledWith(context, {
      actionCode: PERMISSIONS.PATIENTS_READ,
      entityType: "session",
      resultCode: "denied",
      reasonCode: "unauthenticated",
    });

    recordAudit.mockRestore();
  });

  test("ignores unknown permission codes", () => {
    const recordAudit = spyOn(
      auditModule,
      "recordAuditEventSafe"
    ).mockImplementation(() => undefined);
    const context = createAuthenticatedContext();

    honoSecurity.recordHonoSessionDenied(context, "not.a.real.permission");

    expect(recordAudit).not.toHaveBeenCalled();
    recordAudit.mockRestore();
  });
});

describe("chat patient context", () => {
  test("rejects requests without selectedPatientId", () => {
    const parsed = chatPatientSchema.safeParse({
      selectedPatientId: "",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toBe(
        CHAT_REQUIRES_PATIENT_MESSAGE
      );
    }
  });

  test("requireHonoChatAccess delegates to patient read scope", async () => {
    const c = createMockHono();
    const context = createAuthenticatedContext();
    const patientAccess = spyOn(
      honoSecurity,
      "requireHonoPatientAccess"
    ).mockResolvedValue({
      userId: "user-1",
      accessChannel: "ai-chat",
      clinicalRoleCodes: [],
      hashedIp: null,
      impersonatedByUserId: null,
      isImpersonating: false,
      organizationId: null,
      permissions: new Set([PERMISSIONS.PATIENTS_READ]),
      practitionerId: null,
      siteScope: { kind: "organization-wide" },
      userAgent: null,
    });

    const result = await honoSecurity.requireHonoChatAccess(
      c,
      context,
      "patient-123"
    );

    expect(patientAccess).toHaveBeenCalledWith(
      c,
      context,
      "patient-123",
      "read"
    );
    if (!honoSecurity.isHonoResponse(result)) {
      expect(result.permission).toBe(PERMISSIONS.PATIENTS_READ);
    }

    patientAccess.mockRestore();
  });
});

describe("requireHonoPatientDocumentDownload", () => {
  const documentId = "doc-123";
  const mockDocument = {
    id: documentId,
    patientId: "patient-456",
    storageKey: "patient-documents/patient-456/file.pdf",
    mimeType: "application/pdf",
    originalFileName: "informe.pdf",
    sizeBytes: 1024,
    status: "completed",
    createdAt: new Date(),
    updatedAt: new Date(),
    uploadedByUserId: "user-1",
    summaryText: null,
    summaryJson: null,
    extractedText: null,
    errorMessage: null,
  };

  function createContextWithDocument(
    actor: ReturnType<typeof actorFromRoleMatrix>
  ): AuthenticatedContext {
    return {
      ...createAuthenticatedContext(),
      actor,
      accessChannel: "download",
      db: {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: () => Promise.resolve([mockDocument]),
            }),
          }),
        }),
      },
    } as unknown as AuthenticatedContext;
  }

  test("billing with patients.read and attachments.read cannot download", async () => {
    const recordDenied = spyOn(
      auditModule,
      "recordAuthorizationDenied"
    ).mockImplementation(() => undefined);
    const c = createMockHono();
    const billingActor = actorFromRoleMatrix(CLINICAL_ROLES.BILLING);

    expect(billingActor.permissions.has(PERMISSIONS.PATIENTS_READ)).toBe(true);
    expect(billingActor.permissions.has(PERMISSIONS.ATTACHMENTS_READ)).toBe(
      true
    );
    expect(billingActor.permissions.has(PERMISSIONS.ATTACHMENTS_DOWNLOAD)).toBe(
      false
    );

    const result = await honoSecurity.requireHonoPatientDocumentDownload(
      c,
      createContextWithDocument(billingActor),
      documentId
    );

    expect(honoSecurity.isHonoResponse(result)).toBe(true);
    if (honoSecurity.isHonoResponse(result)) {
      expect(result.status).toBe(404);
      expect(await result.json()).toEqual({ error: "Document not found." });
    }
    expect(recordDenied).toHaveBeenCalledWith(
      expect.objectContaining({ actor: billingActor }),
      PERMISSIONS.ATTACHMENTS_DOWNLOAD,
      expect.objectContaining({
        entityId: documentId,
        entityType: "patient_document",
        patientId: mockDocument.patientId,
      })
    );

    recordDenied.mockRestore();
  });

  test("physician with attachments.download delegates patient read scope", async () => {
    const c = createMockHono();
    const physicianActor = actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN);
    const patientAccess = spyOn(
      authorizeModule,
      "requirePatientAccess"
    ).mockResolvedValue(physicianActor);

    const context = createContextWithDocument(physicianActor);
    const result = await honoSecurity.requireHonoPatientDocumentDownload(
      c,
      context,
      documentId
    );

    expect(patientAccess).toHaveBeenCalledWith(
      context,
      mockDocument.patientId,
      "read"
    );
    if (!honoSecurity.isHonoResponse(result)) {
      expect(result.permission).toBe(PERMISSIONS.ATTACHMENTS_DOWNLOAD);
      expect(result.document.id).toBe(documentId);
    }

    patientAccess.mockRestore();
  });
});
