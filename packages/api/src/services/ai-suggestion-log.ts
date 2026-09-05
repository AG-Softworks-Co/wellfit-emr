import { aiSuggestion } from "@ibt-his-platform/db/schema/clinical";

import {
  type AiSurface,
  computeInputDigest,
} from "../ai/suggestion-governance";
import type { Context } from "../context";

type Database = Context["db"];

/**
 * Deja constancia de que un modelo propuso algo, desde donde se le llama.
 *
 * Se registra al proponer y no al aceptar. Si solo se guardara lo aceptado,
 * las sugerencias que nadie miro —las que revelan una funcion inutil o que
 * estorba— no existirian en los datos, y la unica metrica posible seria la que
 * favorece al modelo.
 *
 * Toma la base de datos directamente en vez del contexto oRPC porque quien
 * llama al modelo puede ser un manejador HTTP fuera del enrutador.
 */
export async function logAiSuggestion(
  db: Database,
  options: {
    createdByUserId: string;
    encounterId?: string | null;
    inputSummary?: Record<string, unknown> | null;
    /** Entrada real del modelo: se guarda su huella, nunca su contenido. */
    inputText: string;
    latencyMs?: number | null;
    modelId: string;
    modelProvider: string;
    patientId?: string | null;
    promptVersion: string;
    proposed: Record<string, unknown>;
    subjectId?: string | null;
    subjectType?: string | null;
    surface: AiSurface;
  }
): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(aiSuggestion).values({
    createdBy: options.createdByUserId,
    decision: "pending",
    encounterId: options.encounterId ?? null,
    id,
    inputDigest: await computeInputDigest(options.inputText),
    inputSummaryJson: options.inputSummary ?? null,
    latencyMs: options.latencyMs ?? null,
    modelId: options.modelId,
    modelProvider: options.modelProvider,
    patientId: options.patientId ?? null,
    promptVersion: options.promptVersion,
    proposedJson: options.proposed,
    subjectId: options.subjectId ?? null,
    subjectType: options.subjectType ?? null,
    surface: options.surface,
  });
  return id;
}
