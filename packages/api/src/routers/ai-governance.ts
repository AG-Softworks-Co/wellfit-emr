import { aiSuggestion } from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import type { SQL } from "drizzle-orm";
import { and, count, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";

import {
  AI_DECISIONS,
  AI_SURFACES,
  type AiDecision,
  classifyDecision,
  computeInputDigest,
  describeDecision,
  summarizeDecisions,
} from "../ai/suggestion-governance";
import { recordAuditEventSafe } from "../security/audit";
import { requirePatientAccess } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const idSchema = z.string().min(1);

/**
 * Deja constancia de que un modelo propuso algo.
 *
 * Se registra en el momento de proponer, no al decidir: si solo se guardara lo
 * aceptado, las sugerencias que nadie miro —que son justamente las que revelan
 * una funcion inutil o intrusiva— no existirian en los datos.
 */
const recordSuggestionProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(
    z.object({
      encounterId: idSchema.nullish(),
      inputSummary: z.record(z.string(), z.unknown()).nullish(),
      /** Texto de entrada: se convierte en huella y **no** se guarda. */
      inputText: z.string(),
      latencyMs: z.number().int().min(0).nullish(),
      modelId: idSchema,
      modelProvider: idSchema,
      patientId: idSchema.nullish(),
      promptVersion: idSchema,
      proposed: z.record(z.string(), z.unknown()),
      subjectId: idSchema.nullish(),
      subjectType: idSchema.nullish(),
      surface: z.enum(AI_SURFACES),
    })
  )
  .output(z.object({ id: z.string() }))
  .handler(async ({ context, input }) => {
    if (input.patientId) {
      await requirePatientAccess(context, input.patientId, "write");
    }

    const id = crypto.randomUUID();
    await context.db.insert(aiSuggestion).values({
      createdBy: context.session.user.id,
      decision: "pending",
      encounterId: input.encounterId ?? null,
      id,
      inputDigest: await computeInputDigest(input.inputText),
      inputSummaryJson: (input.inputSummary ?? null) as Record<
        string,
        unknown
      > | null,
      latencyMs: input.latencyMs ?? null,
      modelId: input.modelId,
      modelProvider: input.modelProvider,
      patientId: input.patientId ?? null,
      promptVersion: input.promptVersion,
      proposedJson: input.proposed as Record<string, unknown>,
      subjectId: input.subjectId ?? null,
      subjectType: input.subjectType ?? null,
      surface: input.surface,
    });

    return { id };
  });

/**
 * Registra que hizo la persona con la sugerencia.
 *
 * Compara lo propuesto con lo que finalmente se guardo, en vez de preguntarle
 * a quien revisa si «acepto». Una casilla de conformidad mide la intencion
 * declarada; comparar los valores mide lo que ocurrio.
 */
const recordDecisionProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(
    z.object({
      finalValues: z.record(z.string(), z.unknown()),
      suggestionId: idSchema,
    })
  )
  .output(
    z.object({
      acceptedFields: z.array(z.string()),
      decision: z.enum(AI_DECISIONS),
      discardedFields: z.array(z.string()),
      editedFields: z.array(z.string()),
      summary: z.string(),
    })
  )
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(aiSuggestion)
      .where(eq(aiSuggestion.id, input.suggestionId))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Sugerencia no encontrada.",
      });
    }
    if (existing.patientId) {
      await requirePatientAccess(context, existing.patientId, "write");
    }
    if (existing.decision !== "pending") {
      throw new ORPCError("CONFLICT", {
        message: "Esta sugerencia ya fue revisada.",
      });
    }

    const outcome = classifyDecision(
      toValues(existing.proposedJson),
      toValues(input.finalValues)
    );

    await context.db
      .update(aiSuggestion)
      .set({
        acceptedFields: outcome.acceptedFields.join(",") || null,
        decidedAt: new Date(),
        decidedByUserId: context.session.user.id,
        decision: outcome.decision,
        discardedFields: outcome.discardedFields.join(",") || null,
        editedFields: outcome.editedFields.join(",") || null,
      })
      .where(eq(aiSuggestion.id, input.suggestionId));

    recordAuditEventSafe(context, {
      actionCode: "ai.suggestion.decision",
      entityId: input.suggestionId,
      entityType: "ai_suggestion",
      patientId: existing.patientId,
      reasonCode: outcome.decision,
      resultCode: "success",
    });

    return { ...outcome, summary: describeDecision(outcome) };
  });

function toValues(
  source: Record<string, unknown> | null
): Record<string, string | number | null> {
  const values: Record<string, string | number | null> = {};
  for (const [key, value] of Object.entries(source ?? {})) {
    if (value === null || value === undefined) {
      values[key] = null;
    } else if (typeof value === "number" || typeof value === "string") {
      values[key] = value;
    } else {
      // Un objeto anidado no es un campo que una persona acepte o corrija
      // campo a campo; medirlo como tal daria una tasa sin significado.
      values[key] = JSON.stringify(value);
    }
  }
  return values;
}

/** Panel de gobernanza: que propuso cada superficie y que se hizo con ello. */
const surfaceStatsProcedure = permissionProcedure(PERMISSIONS.AUDIT_READ)
  .input(
    z.object({
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
    })
  )
  .output(
    z.object({
      surfaces: z.array(
        z.object({
          acceptanceRate: z.number().nullable(),
          byDecision: z.record(z.string(), z.number()),
          reviewed: z.number(),
          surface: z.string(),
          total: z.number(),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    const filters: SQL[] = [];
    if (input.from) {
      filters.push(gte(aiSuggestion.createdAt, input.from));
    }
    if (input.to) {
      filters.push(lte(aiSuggestion.createdAt, input.to));
    }

    const rows = await context.db
      .select({
        decision: aiSuggestion.decision,
        surface: aiSuggestion.surface,
        value: count(),
      })
      .from(aiSuggestion)
      .where(filters.length > 0 ? and(...filters) : undefined)
      .groupBy(aiSuggestion.surface, aiSuggestion.decision);

    return {
      surfaces: AI_SURFACES.map((surface) => {
        const decisions: AiDecision[] = [];
        for (const row of rows) {
          if (row.surface === surface) {
            for (let index = 0; index < row.value; index += 1) {
              decisions.push(row.decision as AiDecision);
            }
          }
        }
        return { ...summarizeDecisions(decisions), surface };
      }),
    };
  });

/** Sugerencias recientes de un paciente, para revisar un caso concreto. */
const listByPatientProcedure = permissionProcedure(PERMISSIONS.AUDIT_READ)
  .input(
    z.object({
      limit: z.number().int().min(1).max(100).default(20),
      patientId: idSchema,
    })
  )
  .output(
    z.object({
      suggestions: z.array(
        z.object({
          acceptedFields: z.array(z.string()),
          createdAt: z.date(),
          decidedAt: z.date().nullable(),
          decision: z.string(),
          discardedFields: z.array(z.string()),
          editedFields: z.array(z.string()),
          id: z.string(),
          modelId: z.string(),
          modelProvider: z.string(),
          promptVersion: z.string(),
          surface: z.string(),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    await requirePatientAccess(context, input.patientId, "read");

    const rows = await context.db
      .select()
      .from(aiSuggestion)
      .where(eq(aiSuggestion.patientId, input.patientId))
      .orderBy(desc(aiSuggestion.createdAt))
      .limit(input.limit);

    return {
      suggestions: rows.map((row) => ({
        acceptedFields: splitFields(row.acceptedFields),
        createdAt: row.createdAt,
        decidedAt: row.decidedAt,
        decision: row.decision,
        discardedFields: splitFields(row.discardedFields),
        editedFields: splitFields(row.editedFields),
        id: row.id,
        modelId: row.modelId,
        modelProvider: row.modelProvider,
        promptVersion: row.promptVersion,
        surface: row.surface,
      })),
    };
  });

function splitFields(value: string | null): string[] {
  return value ? value.split(",") : [];
}

export interface AiGovernanceRouter extends Record<string, AnyRouter> {
  listByPatient: typeof listByPatientProcedure;
  recordDecision: typeof recordDecisionProcedure;
  recordSuggestion: typeof recordSuggestionProcedure;
  surfaceStats: typeof surfaceStatsProcedure;
}

export const aiGovernanceRouter: AiGovernanceRouter = {
  listByPatient: listByPatientProcedure,
  recordDecision: recordDecisionProcedure,
  recordSuggestion: recordSuggestionProcedure,
  surfaceStats: surfaceStatsProcedure,
};
