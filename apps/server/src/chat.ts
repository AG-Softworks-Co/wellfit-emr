import { fireworks } from "@ai-sdk/fireworks";
import {
  createMedicalTools,
  SYSTEM_PROMPT,
  UI_TOOLS,
} from "@wellfit-emr/api/ai/agent";
import { PERMISSIONS } from "@wellfit-emr/api/security/permissions";
import { db } from "@wellfit-emr/db";
import {
  allergyIntolerance,
  encounter,
  medicationOrder,
  patient,
  patientDocument,
} from "@wellfit-emr/db/schema/clinical";
import {
  convertToModelMessages,
  stepCountIs,
  streamText,
  type UIMessage,
} from "ai";
import { and, desc, eq } from "drizzle-orm";
import type { Context as HonoContext } from "hono";
import { z } from "zod";

import {
  createHonoSecurityContext,
  isHonoResponse,
  recordHonoAuthorizationSuccess,
  recordHonoSessionDenied,
  requireHonoAuthenticatedContext,
  requireHonoChatAccess,
} from "./security/hono-security";

const CHAT_REQUIRES_PATIENT_MESSAGE =
  "Seleccione un paciente para usar el asistente clínico.";

const chatRequestSchema = z.object({
  messages: z.array(z.custom<UIMessage>()),
  selectedPatientId: z.string().min(1, CHAT_REQUIRES_PATIENT_MESSAGE),
});

export async function chatHandler(c: HonoContext): Promise<Response> {
  const request = c.req.raw;
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const preAuthContext = await createHonoSecurityContext(c, "ai-chat");
  const authContext = await requireHonoAuthenticatedContext(c, "ai-chat");
  if (isHonoResponse(authContext)) {
    recordHonoSessionDenied(preAuthContext, PERMISSIONS.PATIENTS_READ);
    return authContext;
  }

  const requestBody = await request.json().catch((error) => {
    console.error("[ai-chat] invalid request json", error);
    return null;
  });
  const parsedBody = chatRequestSchema.safeParse(requestBody);
  if (!parsedBody.success) {
    console.error("[ai-chat] invalid chat request", parsedBody.error);
    const patientIssue = parsedBody.error.issues.find(
      (issue) => issue.path[0] === "selectedPatientId"
    );
    const message =
      patientIssue?.message === CHAT_REQUIRES_PATIENT_MESSAGE
        ? CHAT_REQUIRES_PATIENT_MESSAGE
        : "Invalid chat request";
    return c.json({ error: message }, 400);
  }

  const { messages, selectedPatientId } = parsedBody.data;

  const access = await requireHonoChatAccess(c, authContext, selectedPatientId);
  if (isHonoResponse(access)) {
    return access;
  }

  recordHonoAuthorizationSuccess(authContext, access.permission, {
    entityType: "patient",
    entityId: selectedPatientId,
    patientId: selectedPatientId,
  });

  console.info("[ai-chat] request received", {
    messageCount: messages.length,
    selectedPatientId,
    userId: authContext.session.user.id,
  });

  const patientContext = await buildPatientContext(selectedPatientId);
  const systemMessage = `${SYSTEM_PROMPT}\n\nCONTEXTO DEL PACIENTE SELECCIONADO:\n${patientContext}`;

  const medicalTools = createMedicalTools(db, {
    selectedPatientId,
    userId: authContext.session.user.id,
  });

  const allTools = { ...medicalTools, ...UI_TOOLS };

  const result = streamText({
    model: fireworks("accounts/fireworks/routers/kimi-k2p6-turbo"),
    system: systemMessage,
    messages: await convertToModelMessages(messages),
    tools: allTools,
    stopWhen: stepCountIs(10),
    onFinish: ({ finishReason, steps, usage }) => {
      console.info("[ai-chat] stream finished", {
        finishReason,
        steps: steps.length,
        usage,
      });
    },
    onStepFinish: ({ finishReason, stepNumber, toolCalls, toolResults }) => {
      console.info("[ai-chat] step finished", {
        finishReason,
        stepNumber,
        toolCalls: toolCalls.map((toolCall) => toolCall.toolName),
        toolResults: toolResults.length,
      });
    },
  });

  return result.toUIMessageStreamResponse({
    onError: formatStreamError,
    headers: {
      "Cache-Control": "no-cache",
      "Content-Encoding": "none",
      "X-Accel-Buffering": "no",
    },
  });
}

function formatStreamError(error: unknown) {
  console.error("[ai-chat] stream error detail", error);
  return "Error generando la respuesta del asistente.";
}

async function buildPatientContext(patientId: string) {
  const [found] = await db
    .select()
    .from(patient)
    .where(eq(patient.id, patientId))
    .limit(1);

  if (!found) {
    return "No se encontró el paciente seleccionado.";
  }

  const [allergies, medications, encounters, documents] = await Promise.all([
    db
      .select()
      .from(allergyIntolerance)
      .where(
        and(
          eq(allergyIntolerance.patientId, patientId),
          eq(allergyIntolerance.status, "active")
        )
      )
      .orderBy(desc(allergyIntolerance.recordedAt))
      .limit(20),
    db
      .select()
      .from(medicationOrder)
      .where(eq(medicationOrder.patientId, patientId))
      .orderBy(desc(medicationOrder.signedAt))
      .limit(20),
    db
      .select()
      .from(encounter)
      .where(eq(encounter.patientId, patientId))
      .orderBy(desc(encounter.startedAt))
      .limit(10),
    db
      .select({
        id: patientDocument.id,
        originalFileName: patientDocument.originalFileName,
        mimeType: patientDocument.mimeType,
        status: patientDocument.status,
        createdAt: patientDocument.createdAt,
        hasSummary: patientDocument.summaryText,
      })
      .from(patientDocument)
      .where(eq(patientDocument.patientId, patientId))
      .orderBy(desc(patientDocument.createdAt))
      .limit(10),
  ]);

  const fullName = `${found.firstName}${found.middleName ? ` ${found.middleName}` : ""} ${found.lastName1}${found.lastName2 ? ` ${found.lastName2}` : ""}`;
  const birthDate = new Date(found.birthDate).toLocaleDateString("es-CO");
  const allergyText =
    allergies.length > 0
      ? allergies
          .map(
            (a) =>
              `- ${a.substanceCode}; criticidad: ${a.criticality ?? "no especificada"}; reacción: ${a.reactionText ?? "sin detalle"}`
          )
          .join("\n")
      : "- Sin alergias activas registradas.";
  const medicationText =
    medications.length > 0
      ? medications
          .map(
            (m) =>
              `- ${m.genericName} ${m.concentration}, ${m.dose} ${m.frequencyText}, duración ${m.durationText}, estado ${m.status}, id ${m.id}`
          )
          .join("\n")
      : "- Sin medicamentos registrados.";
  const encounterText =
    encounters.length > 0
      ? encounters
          .map(
            (e) =>
              `- ${new Date(e.startedAt).toLocaleDateString("es-CO")} [${e.status}] ${e.reasonForVisit}; clase ${e.encounterClass}; id ${e.id}`
          )
          .join("\n")
      : "- Sin atenciones registradas.";

  const documentText =
    documents.length > 0
      ? documents
          .map(
            (d) =>
              `- ${new Date(d.createdAt).toLocaleDateString("es-CO")}: ${d.originalFileName} (${d.mimeType}) — estado: ${d.status}${d.hasSummary ? "; resumen disponible" : ""}; id: ${d.id}`
          )
          .join("\n")
      : "- Sin documentos adjuntos registrados.";

  return `Paciente:
- ID: ${found.id}
- Nombre: ${fullName}
- Documento: ${found.primaryDocumentType} ${found.primaryDocumentNumber}
- Fecha de nacimiento: ${birthDate}
- Sexo al nacer: ${found.sexAtBirth}
- Identidad de género: ${found.genderIdentity ?? "no registrada"}

Alergias activas:
${allergyText}

Medicamentos:
${medicationText}

Atenciones recientes:
${encounterText}

Documentos adjuntos recientes (máx. 10):
${documentText}`;
}
