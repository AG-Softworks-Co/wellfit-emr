import { clinicalRecordRevision } from "@ibt-his-platform/db/schema/clinical";
import { and, asc, desc, eq } from "drizzle-orm";

import {
  computeRevisionHash,
  changedFields as diffFields,
  type RecordEntityType,
  type RecordSnapshot,
  type StoredRevision,
  validateCorrection,
} from "../clinical/record-revision";
import type { Context } from "../context";
import { enqueueWrite } from "../db/write-queue";

/**
 * Escritura y lectura del historial de registros clinicos (R—07).
 *
 * Toda revision se escribe dentro de la misma transaccion que el cambio que la
 * origina: si la fila viva se actualiza pero la revision no llega a guardarse,
 * el historial mentiria — y un historial que a veces miente no sirve para nada.
 */

/**
 * Cola de escrituras de historial.
 *
 * SQLite admite un solo escritor. Envolver la creacion de un registro y su
 * revision en una transaccion alarga la ventana de escritura lo bastante como
 * para que dos creaciones simultaneas —el seed las hace en paralelo— choquen con
 * SQLITE_BUSY. Serializarlas conserva la atomicidad y quita la contienda; es el
 * mismo remedio que ya usa la cadena de auditoria.
 */
export const enqueueRevisionWrite = enqueueWrite;

type Database = Context["db"];
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Database | Transaction;

export interface RevisionAuthor {
  practitionerId: string | null;
  userId: string;
}

export interface RevisionTarget {
  encounterId: string | null;
  entityId: string;
  entityType: RecordEntityType;
  patientId: string;
}

/** Ultima revision de un registro: el eslabon al que engancha la siguiente. */
async function lastRevision(
  executor: Executor,
  target: Pick<RevisionTarget, "entityId" | "entityType">
) {
  const [row] = await executor
    .select({
      hashSha256: clinicalRecordRevision.hashSha256,
      revisionNo: clinicalRecordRevision.revisionNo,
    })
    .from(clinicalRecordRevision)
    .where(
      and(
        eq(clinicalRecordRevision.entityType, target.entityType),
        eq(clinicalRecordRevision.entityId, target.entityId)
      )
    )
    .orderBy(desc(clinicalRecordRevision.revisionNo))
    .limit(1);
  return row ?? null;
}

async function writeRevision(
  executor: Executor,
  options: {
    author: RevisionAuthor;
    changeReason: string | null;
    changedFields: string[];
    occurredAt: Date;
    payload: RecordSnapshot;
    target: RevisionTarget;
  }
): Promise<{ hashSha256: string; revisionNo: number }> {
  const previous = await lastRevision(executor, options.target);
  const revisionNo = (previous?.revisionNo ?? 0) + 1;
  const previousHashSha256 = previous?.hashSha256 ?? null;

  const hashSha256 = await computeRevisionHash({
    changeReason: options.changeReason,
    entityId: options.target.entityId,
    entityType: options.target.entityType,
    occurredAt: options.occurredAt,
    payload: options.payload,
    previousHashSha256,
    revisionNo,
  });

  await executor.insert(clinicalRecordRevision).values({
    authorPractitionerId: options.author.practitionerId,
    authorUserId: options.author.userId,
    changeReason: options.changeReason,
    changedFields: options.changedFields.length
      ? options.changedFields.join(",")
      : null,
    encounterId: options.target.encounterId,
    entityId: options.target.entityId,
    entityType: options.target.entityType,
    hashSha256,
    id: crypto.randomUUID(),
    occurredAt: options.occurredAt,
    patientId: options.target.patientId,
    payloadJson: options.payload as Record<string, unknown>,
    previousHashSha256,
    revisionNo,
  });

  return { hashSha256, revisionNo };
}

/**
 * Primera revision: el estado con el que nace el registro.
 *
 * No lleva motivo — crear no es corregir. Existe para que la historia empiece
 * en el valor original y no en la primera correccion, que es lo que haria
 * imposible saber que se registro al principio.
 */
export function recordCreationRevision(
  executor: Executor,
  options: {
    author: RevisionAuthor;
    occurredAt?: Date;
    payload: RecordSnapshot;
    target: RevisionTarget;
  }
): Promise<{ hashSha256: string; revisionNo: number }> {
  return writeRevision(executor, {
    author: options.author,
    changeReason: null,
    changedFields: [],
    occurredAt: options.occurredAt ?? new Date(),
    payload: options.payload,
    target: options.target,
  });
}

export interface CorrectionOutcome {
  changedFields: string[];
  error: { code: string; message: string } | null;
  revisionNo: number | null;
}

/**
 * Revision de correccion: exige motivo y solo se escribe si algo cambio.
 *
 * Devuelve el error en lugar de lanzarlo para que quien llama decida como
 * presentarlo; el router lo convierte en un `BAD_REQUEST` con el mensaje ya
 * redactado para quien esta corrigiendo.
 */
export async function recordCorrectionRevision(
  executor: Executor,
  options: {
    author: RevisionAuthor;
    before: RecordSnapshot;
    changeReason: string | null | undefined;
    occurredAt?: Date;
    payload: RecordSnapshot;
    target: RevisionTarget;
  }
): Promise<CorrectionOutcome> {
  const fields = diffFields(options.before, options.payload);
  const error = validateCorrection(options.changeReason, fields);
  if (error) {
    return { changedFields: fields, error, revisionNo: null };
  }

  const { revisionNo } = await writeRevision(executor, {
    author: options.author,
    changeReason: options.changeReason?.trim() ?? null,
    changedFields: fields,
    occurredAt: options.occurredAt ?? new Date(),
    payload: options.payload,
    target: options.target,
  });

  return { changedFields: fields, error: null, revisionNo };
}

export interface RevisionRow extends StoredRevision {
  authorPractitionerId: string | null;
  authorUserId: string;
  changedFieldList: string[];
  id: string;
}

/** Historial completo de un registro, de la mas antigua a la mas reciente. */
export async function listRecordRevisions(
  executor: Executor,
  target: Pick<RevisionTarget, "entityId" | "entityType">
): Promise<RevisionRow[]> {
  const rows = await executor
    .select()
    .from(clinicalRecordRevision)
    .where(
      and(
        eq(clinicalRecordRevision.entityType, target.entityType),
        eq(clinicalRecordRevision.entityId, target.entityId)
      )
    )
    .orderBy(asc(clinicalRecordRevision.revisionNo));

  return rows.map((row) => ({
    authorPractitionerId: row.authorPractitionerId,
    authorUserId: row.authorUserId,
    changedFieldList: row.changedFields ? row.changedFields.split(",") : [],
    changeReason: row.changeReason,
    entityId: row.entityId,
    entityType: row.entityType,
    hashSha256: row.hashSha256,
    id: row.id,
    occurredAt: row.occurredAt,
    payload: (row.payloadJson ?? {}) as RecordSnapshot,
    previousHashSha256: row.previousHashSha256,
    revisionNo: row.revisionNo,
  }));
}
