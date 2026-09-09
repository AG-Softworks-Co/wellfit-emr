import {
  appointment,
  encounter,
  patient,
  site,
} from "@ibt-his-platform/db/schema/clinical";
import type { SQL } from "drizzle-orm";
import { and, eq, exists, inArray, notExists, or } from "drizzle-orm";

import type { Context } from "../context";
import type { ActorAccessContext } from "./access-context";
import { CLINICAL_ROLES } from "./permissions";

export interface PatientCareSiteLink {
  organizationId: string;
  siteId: string;
}

function actorCanAccessSiteLocal(
  actor: ActorAccessContext,
  siteId: string
): boolean {
  if (actor.siteScope.kind === "organization-wide") {
    return true;
  }
  return actor.siteScope.siteIds.includes(siteId);
}

/**
 * True when the actor's only clinical role is `patient_portal`.
 *
 * Un usuario de portal **esta ligado a una sede**, igual que el personal, porque
 * la tabla de roles es la misma. Eso hace que cualquier alcance por sede lo
 * trate como si trabajara alli: veria a todos los pacientes atendidos en esa
 * sede y todas sus atenciones. No es un matiz — es la historia clinica de la
 * institucion entera.
 *
 * Lo que falta para que el portal sirva no es aflojar el alcance, es el
 * **vinculo titular**: nada dice todavia que este usuario *es* este paciente.
 * Mientras no exista, la unica postura defendible es que no alcance a nadie, y
 * esta funcion es la que lo decide. Ver `R-SEC-011`.
 */
export function actorIsPatientPortalOnly(actor: ActorAccessContext): boolean {
  return (
    actor.clinicalRoleCodes.length > 0 &&
    actor.clinicalRoleCodes.every(
      (code) => code === CLINICAL_ROLES.PATIENT_PORTAL
    )
  );
}

/** Lo que se responde cuando el portal intenta alcanzar datos clinicos. */
export const PATIENT_PORTAL_CLOSED_MESSAGE =
  "El portal del paciente todavía no expone acceso a historia clínica: falta el vínculo que diga a qué paciente corresponde esta cuenta.";

/**
 * Whether a patient is reachable for the actor via encounter/appointment sites.
 * Pure function — use {@link loadPatientCareSiteLinks} for DB resolution.
 */
export function patientMatchesActorHorizontalScope(
  actor: ActorAccessContext,
  careLinks: readonly PatientCareSiteLink[]
): boolean {
  if (actorIsPatientPortalOnly(actor)) {
    return false;
  }

  if (actor.siteScope.kind === "organization-wide") {
    if (actor.organizationId === null) {
      return careLinks.length === 0;
    }
    if (careLinks.length === 0) {
      return true;
    }
    return careLinks.some(
      (link) => link.organizationId === actor.organizationId
    );
  }

  /**
   * Paciente sin ninguna atencion ni cita: es alcanzable.
   *
   * El vinculo con la sede nace de la primera cita o atencion, asi que exigirlo
   * antes de crearla dejaba un circulo cerrado: Admision registraba al paciente
   * y acto seguido no podia agendarle la primera cita. Bloqueaba justo el caso
   * mas comun — el paciente nuevo — para todo rol ligado a una sede, que es el
   * montaje normal de una IPS.
   *
   * No abre nada: un paciente sin citas ni atenciones no tiene informacion
   * clinica en ninguna sede, y el permiso (`patients.read` / `patients.write`)
   * se sigue exigiendo aparte. En cuanto existe la primera cita, el vinculo
   * queda creado y vuelve a mandar el alcance por sede de aqui abajo. Es la
   * misma regla que ya aplicaba el actor con alcance de organizacion.
   */
  if (careLinks.length === 0) {
    return true;
  }

  return careLinks.some((link) => actorCanAccessSiteLocal(actor, link.siteId));
}

/** Distinct care sites for a patient from encounters and appointments. */
export async function loadPatientCareSiteLinks(
  context: Context,
  patientId: string
): Promise<PatientCareSiteLink[]> {
  const encounterRows = await context.db
    .selectDistinct({
      organizationId: site.organizationId,
      siteId: encounter.siteId,
    })
    .from(encounter)
    .innerJoin(site, eq(encounter.siteId, site.id))
    .where(eq(encounter.patientId, patientId));

  const appointmentRows = await context.db
    .selectDistinct({
      organizationId: site.organizationId,
      siteId: appointment.siteId,
    })
    .from(appointment)
    .innerJoin(site, eq(appointment.siteId, site.id))
    .where(eq(appointment.patientId, patientId));

  const bySiteId = new Map<string, PatientCareSiteLink>();
  for (const row of [...encounterRows, ...appointmentRows]) {
    if (!bySiteId.has(row.siteId)) {
      bySiteId.set(row.siteId, {
        siteId: row.siteId,
        organizationId: row.organizationId,
      });
    }
  }

  return [...bySiteId.values()].sort((a, b) =>
    a.siteId.localeCompare(b.siteId)
  );
}

export interface PatientListScopeFilter {
  /** Filter patients with care at any site in this organization (org-wide actor). */
  organizationId: string | null;
  /** Filter patients with care at these sites (explicit `siteId` or site-bound actor). */
  siteIds: readonly string[] | null;
}

/**
 * Un paciente **sin ninguna cita ni atencion**, en SQL.
 *
 * Es la mitad que faltaba de la regla que ya aplicaba
 * {@link patientMatchesActorHorizontalScope}: abrir la ficha de un paciente
 * recien creado funcionaba, pero **listarlo no**, porque el filtro de la lista
 * exigia una cita o una atencion que el paciente aun no tiene.
 *
 * El efecto para quien usa el sistema era el peor posible: Admision registraba
 * al paciente, el registro **si** quedaba guardado, y desaparecia de la lista
 * al instante. Parece que no persiste; lo que pasa es que no se ve.
 *
 * La regla vive en dos lenguajes —una funcion pura y una condicion SQL— y por
 * eso pudo divergir: la excepcion se escribio en el primero y no en el segundo.
 */
function patientHasNoCareLinks(db: Context["db"]): SQL | undefined {
  return and(
    notExists(
      db
        .select({ patientId: encounter.patientId })
        .from(encounter)
        .where(eq(encounter.patientId, patient.id))
    ),
    notExists(
      db
        .select({ patientId: appointment.patientId })
        .from(appointment)
        .where(eq(appointment.patientId, patient.id))
    )
  );
}

/** Drizzle condition: patient row has encounter or appointment in list scope. */
export function patientInListScopeCondition(
  db: Context["db"],
  filter: PatientListScopeFilter
): SQL | undefined {
  if (filter.siteIds && filter.siteIds.length > 0) {
    const siteIds = [...filter.siteIds];
    return or(
      exists(
        db
          .select({ patientId: encounter.patientId })
          .from(encounter)
          .where(
            and(
              eq(encounter.patientId, patient.id),
              inArray(encounter.siteId, siteIds)
            )
          )
      ),
      exists(
        db
          .select({ patientId: appointment.patientId })
          .from(appointment)
          .where(
            and(
              eq(appointment.patientId, patient.id),
              inArray(appointment.siteId, siteIds)
            )
          )
      ),
      patientHasNoCareLinks(db)
    );
  }

  if (filter.organizationId) {
    const orgId = filter.organizationId;
    return or(
      exists(
        db
          .select({ patientId: encounter.patientId })
          .from(encounter)
          .innerJoin(site, eq(encounter.siteId, site.id))
          .where(
            and(
              eq(encounter.patientId, patient.id),
              eq(site.organizationId, orgId)
            )
          )
      ),
      exists(
        db
          .select({ patientId: appointment.patientId })
          .from(appointment)
          .innerJoin(site, eq(appointment.siteId, site.id))
          .where(
            and(
              eq(appointment.patientId, patient.id),
              eq(site.organizationId, orgId)
            )
          )
      ),
      patientHasNoCareLinks(db)
    );
  }

  return;
}

/** Resolves list filter from actor + optional explicit `siteId`. */
export function resolvePatientListScopeFilter(
  actor: ActorAccessContext,
  siteId?: string
): PatientListScopeFilter {
  if (siteId) {
    return { siteIds: [siteId], organizationId: null };
  }

  if (actor.siteScope.kind === "organization-wide") {
    return { siteIds: null, organizationId: actor.organizationId };
  }

  return { siteIds: [...actor.siteScope.siteIds], organizationId: null };
}
