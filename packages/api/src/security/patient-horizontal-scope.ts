import {
  appointment,
  encounter,
  patient,
  site,
} from "@wellfit-emr/db/schema/clinical";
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

/** True when the actor's only clinical role is `patient_portal` (no titular binding yet). */
export function actorIsPatientPortalOnly(actor: ActorAccessContext): boolean {
  return (
    actor.clinicalRoleCodes.length > 0 &&
    actor.clinicalRoleCodes.every(
      (code) => code === CLINICAL_ROLES.PATIENT_PORTAL
    )
  );
}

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
   * Paciente sin ninguna atención ni cita: es alcanzable solo si el actor
   * tiene al menos una sede asignada.
   *
   * El vínculo con la sede nace de la primera cita o atención, así que
   * exigirlo antes de crearla dejaba un círculo cerrado: Admisión registraba
   * al paciente y acto seguido no podía agendarle la primera cita. Bloqueaba
   * justo el caso más común — el paciente nuevo — para todo rol ligado a una
   * sede, que es el montaje normal de una IPS.
   *
   * No abre nada: un paciente sin citas ni atenciones no tiene información
   * clínica en ninguna sede (nada que enumerar cross-sede), y el permiso
   * (`patients.read` / `patients.write`) se sigue exigiendo aparte. En cuanto
   * existe la primera cita, el vínculo queda creado y vuelve a mandar el
   * alcance por sede de aquí abajo. Es la misma regla que ya aplicaba el actor
   * con alcance de organización. El portal del paciente sigue denegado arriba
   * hasta el vínculo titular.
   *
   * Un actor site-bound con `siteIds: []` no tiene sede a la que pertenecer:
   * devolver `true` aquí sería fail-open (cualquier paciente sin vínculos
   * quedaría alcanzable). Se exige al menos una sede asignada.
   */
  if (careLinks.length === 0) {
    return (
      actor.siteScope.kind === "sites" && actor.siteScope.siteIds.length > 0
    );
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

/** Drizzle condition: patient row has encounter or appointment in list scope.
 *
 * Rama `siteIds`: además del `EXISTS` en las sedes del actor, incluye a los
 * pacientes SIN NINGÚN vínculo asistencial (`NOT EXISTS` en ambas tablas).
 * Sin vínculos no hay sede a la que pertenezcan, luego no hay fuga
 * cross-sede; es la contrapartida en listado de
 * `patientMatchesActorHorizontalScope` (acceso directo), que ya abre ese
 * caso para que Admisión pueda agendar la primera cita al recién registrado.
 * Con vínculos solo en otra sede siguen excluidos (el `EXISTS` no matchea y
 * el `NOT EXISTS` es falso).
 */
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
      and(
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
      )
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
      )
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
