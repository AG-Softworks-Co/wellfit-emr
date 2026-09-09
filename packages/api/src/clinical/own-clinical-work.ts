import {
  clinicalDocument,
  clinicalDocumentVersion,
  encounter,
  encounterParticipant,
} from "@ibt-his-platform/db/schema/clinical";
import { ORPCError } from "@orpc/server";
import type { SQL } from "drizzle-orm";
import { and, eq, exists } from "drizzle-orm";

import type { Context } from "../context";
import { requireActor } from "../security/authorize";

/**
 * Lo que este profesional ha hecho.
 *
 * Cinco pantallas del clinico se abrian rotas: sin paciente ni atencion
 * contestaban «Provide patientId or encounterId» y no enseñaban nada. Era el
 * caso normal, no el raro — quien entra por el menu no viene de ningun
 * paciente—, y la respuesta no fue aflojar la barrera sino darle un alcance.
 *
 * **El alcance es «lo mio», no «lo de mis pacientes».** Son dos cosas
 * distintas y la diferencia importa:
 *
 * - En el **menu**, «Atenciones» son las atenciones que yo atendi, y
 *   «Prescripciones» las que yo receté. Es una bandeja de trabajo: lo que he
 *   hecho y aquello sobre lo que tengo algo pendiente.
 * - En la **ficha del paciente** sigue estando **todo** su historial, incluida
 *   la atencion de otro colega y quien lo atendio. Ahi la pregunta es «que le
 *   ha pasado a esta persona», y responderla a medias seria peor que no
 *   responderla.
 *
 * La primera version acotaba por *paciente* —cualquier acto de alguien que
 * hubiera pasado por mi consulta— y llenaba la bandeja del medico con trabajo
 * de otros.
 *
 * **No es un permiso, es un alcance.** El permiso clinico se sigue exigiendo
 * aparte: esto solo decide *cual* de lo que ya puede ver sale en una lista sin
 * filtrar.
 */

/** Lo que se responde a quien no es nadie clinicamente y no filtra. */
export const NO_PRACTITIONER_SCOPE_MESSAGE =
  "Indique el paciente o la atención: esta cuenta no está vinculada a un profesional, así que no tiene trabajo propio que listar.";

/**
 * El profesional cuyo trabajo se lista, o `null` si la consulta ya viene
 * acotada por paciente o atencion.
 *
 * Se repetia el mismo bloque en cinco routers —comprobar si hay filtro,
 * resolver el actor, rechazar a quien no es profesional—. Aparte de la
 * duplicacion, en uno de ellos empujaba la complejidad del manejador por
 * encima del limite: la logica de alcance no es la del listado.
 */
export async function resolveOwnWorkScope(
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

/**
 * Atenciones en las que **participa** este profesional.
 *
 * Es la unica de las seis listas que no tiene una columna de autor: la
 * atencion no pertenece a nadie, se atiende entre varios, y por eso la
 * relacion vive en `encounter_participant`.
 */
export function encounterAttendedByCondition(
  db: Context["db"],
  practitionerId: string
): SQL | undefined {
  return exists(
    db
      .select({ id: encounterParticipant.id })
      .from(encounterParticipant)
      .where(
        and(
          eq(encounterParticipant.encounterId, encounter.id),
          eq(encounterParticipant.practitionerId, practitionerId)
        )
      )
  );
}

/**
 * Documentos de los que este profesional firmo **alguna version**.
 *
 * El autor no esta en el documento sino en cada version, que es lo correcto: un
 * documento corregido por otro sigue siendo tambien del primero, y ninguno de
 * los dos deberia perderlo de vista.
 */
export function documentAuthoredByCondition(
  db: Context["db"],
  practitionerId: string
): SQL | undefined {
  return exists(
    db
      .select({ id: clinicalDocumentVersion.id })
      .from(clinicalDocumentVersion)
      .where(
        and(
          eq(clinicalDocumentVersion.documentId, clinicalDocument.id),
          eq(clinicalDocumentVersion.authorPractitionerId, practitionerId)
        )
      )
  );
}
