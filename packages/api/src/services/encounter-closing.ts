/**
 * El único sitio del sistema que cierra un episodio.
 *
 * Simétrico a `encounter-creation.ts`, y por la misma razón. Cerrar tenía dos
 * puertas: el alta —que exige financiador (D-1), diagnóstico principal (D-2) y
 * destino de egreso, y cierra las participaciones abiertas— y
 * `encounters.close`, que no exigía nada de eso. Era la puerta que usaba la
 * siembra, y de ahí salían los tres estados imposibles que las invariantes
 * encontraban en cada arranque limpio.
 *
 * # Red y guardia no son lo mismo
 *
 * Las invariantes de dominio vigilaban esto por detrás: si alguien cruzaba la
 * puerta mala, `bun run invariants` se ponía rojo. Pero eso es una **red**, y
 * una red atrapa después — cuando el episodio ya está cerrado, el paciente en
 * su casa y la atención sin financiador que nadie va a poder reconstruir. Una
 * **guardia** impide antes. Se quieren las dos, en ese orden.
 *
 * # Qué no vive aquí
 *
 * Las reglas propias del alta —destino de egreso reconocido, medicación sin
 * dispensar, referencia registrada— siguen en `clinical/discharge.ts`. Aquí
 * está solo lo que tiene que ser cierto de **cualquier** episodio cerrado, lo
 * cruce quien lo cruce.
 */

import {
  diagnosis,
  encounter,
  encounterParticipant,
} from "@ibt-his-platform/db/schema/clinical";
import { ORPCError } from "@orpc/server";
import { and, count, eq, isNull } from "drizzle-orm";
import { assertCoverageBeforeClosing } from "../clinical/encounter-coverage";
import type { Db } from "../context";

type ClosedEncounter = typeof encounter.$inferSelect;

/** La base, o una transacción ya abierta. */
type EncounterWriter = Pick<Db, "update">;

/** Campos que solo el alta rellena. */
export interface DischargeFields {
  dischargeDestination: string;
  dischargedBy: string | null;
  dischargeNote: string | null;
}

/**
 * Comprueba que el episodio se puede cerrar.
 *
 * Exportada aparte porque el alta la quiere **antes** de empezar su
 * transacción: rechazar a mitad dejaría medicación conciliada y camas liberadas
 * sobre un episodio que sigue abierto.
 */
export async function assertEncounterCloseable(
  db: Db,
  encounterId: string
): Promise<ClosedEncounter> {
  const [existing] = await db
    .select()
    .from(encounter)
    .where(eq(encounter.id, encounterId))
    .limit(1);

  if (!existing) {
    throw new ORPCError("NOT_FOUND", { message: "Episodio no encontrado." });
  }

  /*
    Un episodio documental no es una atencion: es papel que entra al expediente.
    No tiene financiador que exigir ni diagnostico que registrar, y pedirselo
    impediria archivar un informe de fuera.
  */
  if (existing.encounterType === "documentary") {
    return existing;
  }

  const coverageError = assertCoverageBeforeClosing(existing.coverageId);
  if (coverageError) {
    throw new ORPCError("CONFLICT", { message: coverageError.message });
  }

  const [principal] = await db
    .select({ total: count() })
    .from(diagnosis)
    .where(and(eq(diagnosis.encounterId, encounterId), eq(diagnosis.rank, 1)));

  if ((principal?.total ?? 0) === 0) {
    throw new ORPCError("CONFLICT", {
      message:
        "El episodio no tiene diagnóstico principal. Regístrelo antes de cerrarlo: sin él no consta de qué se atendió al paciente, y la atención no se puede reportar ni facturar.",
    });
  }

  return existing;
}

/**
 * Cierra un episodio. **Es el único camino.**
 *
 * Cierra también las participaciones abiertas, con la fecha del propio
 * episodio. No es inventar un dato: la participación terminó cuando terminó la
 * atención, y eso es un hecho. Dejarlas abiertas deja al profesional figurando
 * como responsable de algo terminado, y atribuye mal la carga asistencial.
 */
export async function closeEncounterRecord(params: {
  discharge?: DischargeFields;
  endedAt: Date;
  encounterId: string;
  status?: string;
  writer: EncounterWriter;
}): Promise<void> {
  const { discharge, encounterId, endedAt, writer } = params;

  await writer
    .update(encounterParticipant)
    .set({ endedAt })
    .where(
      and(
        eq(encounterParticipant.encounterId, encounterId),
        isNull(encounterParticipant.endedAt)
      )
    );

  await writer
    .update(encounter)
    .set({
      endedAt,
      status: params.status ?? "finished",
      ...(discharge
        ? {
            dischargeDestination: discharge.dischargeDestination,
            dischargeNote: discharge.dischargeNote,
            dischargedBy: discharge.dischargedBy,
          }
        : {}),
    })
    .where(eq(encounter.id, encounterId));
}
