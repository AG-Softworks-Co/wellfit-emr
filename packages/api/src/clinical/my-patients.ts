import {
  appointment,
  encounter,
  encounterParticipant,
} from "@ibt-his-platform/db/schema/clinical";
import { ORPCError } from "@orpc/server";
import type { SQL } from "drizzle-orm";
import { and, eq, exists, or } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import type { Context } from "../context";
import { requireActor } from "../security/authorize";

/**
 * Los pacientes de un profesional.
 *
 * Varias pantallas del clinico —documentos, ordenes, interconsultas,
 * incapacidades— se abrian rotas: sin paciente ni atencion contestaban
 * «Provide patientId or encounterId» y no enseñaban nada. La barrera era
 * correcta en lo que evitaba —el expediente entero de la institucion— y
 * equivocada en lo que impedia, porque **quien entra por el menu no viene de
 * ningun paciente**.
 *
 * La respuesta no es aflojar la barrera sino darle un alcance: **los suyos**.
 *
 * ¿Y quien es «suyo»? Alguien con quien existe una relacion asistencial
 * registrada, y de eso el sistema ya tiene dos huellas:
 *
 * - una **cita** con ese profesional, y
 * - una **atencion** en la que ese profesional participa.
 *
 * Hacen falta las dos. Solo con la cita se perderia al paciente de urgencias,
 * que llega sin cita y al que igualmente se atiende; solo con la atencion se
 * perderia a quien tiene cita para mañana y sobre quien ya hay que poder
 * documentar algo antes de que llegue.
 *
 * **No es un permiso, es un alcance.** El permiso clinico se sigue exigiendo
 * aparte: esto solo decide *cuales* de los pacientes que ya puede ver salen en
 * una lista sin filtrar.
 */
export function patientOfPractitionerCondition(
  db: Context["db"],
  practitionerId: string,
  patientIdColumn: Parameters<typeof eq>[0]
): SQL | undefined {
  /*
    El `encounter` de dentro va con alias, y no es un detalle de estilo.

    Sin el, cuando la consulta de fuera **tambien** recorre `encounter` —como
    la de interconsultas, que cuelgan de la atencion— la correlacion se pierde:
    `encounter.patient_id = encounter.patient_id` compara la fila consigo misma
    y sale siempre cierta. El filtro dejaba de filtrar en silencio, que es la
    peor forma de fallar de un alcance.

    Se vio comparando lo que devolvia la API con lo que decia la base: 10 y 10
    donde tenian que ser 6 y 0.
  */
  const careEncounter = alias(encounter, "care_encounter");

  return or(
    exists(
      db
        .select({ id: appointment.id })
        .from(appointment)
        .where(
          and(
            eq(appointment.patientId, patientIdColumn),
            eq(appointment.practitionerId, practitionerId)
          )
        )
    ),
    exists(
      db
        .select({ id: careEncounter.id })
        .from(careEncounter)
        .innerJoin(
          encounterParticipant,
          eq(encounterParticipant.encounterId, careEncounter.id)
        )
        .where(
          and(
            eq(careEncounter.patientId, patientIdColumn),
            eq(encounterParticipant.practitionerId, practitionerId)
          )
        )
    )
  );
}

/** Lo que se responde a quien no es nadie clinicamente y no filtra. */
export const NO_PRACTITIONER_SCOPE_MESSAGE =
  "Indique el paciente o la atención: esta cuenta no está vinculada a un profesional, así que no tiene pacientes propios.";

/**
 * El profesional cuyos pacientes se van a listar, o `null` si la consulta ya
 * viene acotada por paciente o atencion.
 *
 * Se repetia el mismo bloque en cinco routers —comprobar si hay filtro,
 * resolver el actor, rechazar a quien no es profesional—. Aparte de la
 * duplicacion, en uno de ellos empujaba la complejidad del manejador por
 * encima del limite: la logica de alcance no es la del listado y no tenia por
 * que vivir dentro de el.
 */
export async function resolveMyPatientsScope(
  context: Context,
  hasExplicitFilter: boolean
): Promise<string | null> {
  if (hasExplicitFilter) {
    return null;
  }

  const actor = await requireActor(context);
  if (!actor.practitionerId) {
    throw new ORPCError("BAD_REQUEST", {
      message: NO_PRACTITIONER_SCOPE_MESSAGE,
    });
  }
  return actor.practitionerId;
}
