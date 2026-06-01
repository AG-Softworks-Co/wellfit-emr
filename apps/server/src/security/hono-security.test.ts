import { describe, expect, spyOn, test } from "bun:test";
import { ORPCError } from "@orpc/server";
import type { Context } from "@wellfit-emr/api/context";
// biome-ignore lint/performance/noNamespaceImport: spyOn requires the module object in tests
import * as auditModule from "@wellfit-emr/api/security/audit";
import { PERMISSIONS } from "@wellfit-emr/api/security/permissions";
import type { Context as HonoContext } from "hono";
import { z } from "zod";
// biome-ignore lint/performance/noNamespaceImport: spyOn requires the module object in tests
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
