import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { appointment, encounter } from "@wellfit-emr/db/schema/clinical";
import { and, asc, count, desc, eq, like, notInArray, or } from "drizzle-orm";
import { z } from "zod";

import type { Context } from "../context";
import { cancelPendingNotificationsSafe } from "../notifications/enqueue";
import {
  recordAuditEventSafe,
  recordAuthorizationSuccess,
} from "../security/audit";
import {
  requirePatientAccess,
  requireSiteOrPatientListScope,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  encounterScopedProcedure,
  permissionProcedure,
  siteScopedProcedure,
} from "../security/procedures";
import {
  RIPS_TABLE_NAMES,
  validateRipsCode,
} from "../services/rips-validation";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();
const encounterTypeSchema = z.enum(["clinical", "documentary"]);

const encounterSchema = z.object({
  admissionSource: z.string().nullable(),
  careModality: z.string(),
  causeExternalCode: z.string().nullable(),
  condicionDestinoCode: z.string().nullable(),
  createdAt: z.date(),
  encounterClass: z.string(),
  encounterType: encounterTypeSchema,
  endedAt: z.date().nullable(),
  finalidadConsultaCode: z.string().nullable(),
  id: z.string(),
  modalidadAtencionCode: z.string().nullable(),
  patientId: z.string(),
  reasonForVisit: z.string(),
  serviceUnitId: z.string(),
  siteId: z.string(),
  startedAt: z.date(),
  status: z.string(),
  updatedAt: z.date(),
  vidaCode: z.string().nullable(),
});

const createEncounterSchema = z.object({
  admissionSource: optionalNullableStringSchema,
  careModality: nonEmptyStringSchema,
  causeExternalCode: optionalNullableStringSchema,
  condicionDestinoCode: optionalNullableStringSchema,
  encounterClass: nonEmptyStringSchema,
  encounterType: encounterTypeSchema.default("clinical"),
  finalidadConsultaCode: optionalNullableStringSchema,
  modalidadAtencionCode: optionalNullableStringSchema,
  patientId: nonEmptyStringSchema,
  reasonForVisit: nonEmptyStringSchema,
  serviceUnitId: nonEmptyStringSchema,
  siteId: nonEmptyStringSchema,
  startedAt: z.coerce.date(),
  status: nonEmptyStringSchema.default("in-progress"),
  vidaCode: optionalNullableStringSchema,
});

const updateEncounterSchema = createEncounterSchema.partial().extend({
  id: nonEmptyStringSchema,
  endedAt: z.coerce.date().nullable().optional(),
});

const getEncounterSchema = z.object({
  id: nonEmptyStringSchema,
});

const listEncountersSchema = z.object({
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  encounterType: encounterTypeSchema.optional(),
  patientId: z.string().min(1).optional(),
  search: z.string().min(1).optional(),
  siteId: z.string().min(1).optional(),
  sortBy: z.enum(["createdAt", "startedAt", "updatedAt"]).default("startedAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
  status: z.string().min(1).optional(),
});

const closeEncounterSchema = z.object({
  endedAt: z.coerce.date(),
  id: nonEmptyStringSchema,
  status: nonEmptyStringSchema.default("finished"),
});

const deleteEncounterSchema = z.object({
  id: nonEmptyStringSchema,
});

const listEncountersResponseSchema = z.object({
  encounters: z.array(encounterSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

async function validateEncounterRipsFields(
  db: Parameters<typeof validateRipsCode>[0],
  input: Partial<z.infer<typeof createEncounterSchema>>
) {
  if (input.encounterClass) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.grupoServicios,
      input.encounterClass,
      {
        requireEnabled: true,
      }
    );
  }
  if (input.careModality) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.modalidadAtencion,
      input.careModality,
      { requireEnabled: true }
    );
  }
  if (input.admissionSource) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.viaIngreso,
      input.admissionSource,
      {
        requireEnabled: true,
      }
    );
  }
  if (input.causeExternalCode) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.causaExterna,
      input.causeExternalCode,
      { requireEnabled: true }
    );
  }
  if (input.finalidadConsultaCode) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.finalidadConsulta,
      input.finalidadConsultaCode,
      { requireEnabled: true }
    );
  }
  if (input.condicionDestinoCode) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.condicionDestino,
      input.condicionDestinoCode,
      { requireEnabled: true }
    );
  }
  if (input.modalidadAtencionCode) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.modalidadAtencion,
      input.modalidadAtencionCode,
      { requireEnabled: true }
    );
  }
}

const createEncounterProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_WRITE
)
  .input(createEncounterSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.ENCOUNTERS_WRITE,
      (input) => (input as z.infer<typeof createEncounterSchema>).siteId
    )
  )
  .output(encounterSchema)
  .handler(async ({ context, input }) => {
    await requirePatientAccess(context, input.patientId, "write");

    if (input.encounterType === "clinical") {
      await validateEncounterRipsFields(context.db, input);
    }

    const [createdEncounter] = await context.db
      .insert(encounter)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    if (!createdEncounter) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to create encounter.",
      });
    }

    return createdEncounter;
  });

const getEncounterProcedure = permissionProcedure(PERMISSIONS.ENCOUNTERS_READ)
  .input(getEncounterSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.ENCOUNTERS_READ,
      (input) => (input as z.infer<typeof getEncounterSchema>).id
    )
  )
  .output(encounterSchema)
  .handler(async ({ context, input }) => {
    const [foundEncounter] = await context.db
      .select()
      .from(encounter)
      .where(eq(encounter.id, input.id))
      .limit(1);

    if (!foundEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    return foundEncounter;
  });

const listEncountersProcedure = permissionProcedure(PERMISSIONS.ENCOUNTERS_READ)
  .input(listEncountersSchema)
  .output(listEncountersResponseSchema)
  .handler(async ({ context, input }) => {
    await requireSiteOrPatientListScope(context, input, "read");

    const filters = [
      input.encounterType
        ? eq(encounter.encounterType, input.encounterType)
        : undefined,
      input.patientId ? eq(encounter.patientId, input.patientId) : undefined,
      input.siteId ? eq(encounter.siteId, input.siteId) : undefined,
      input.status ? eq(encounter.status, input.status) : undefined,
      input.search
        ? or(
            like(encounter.reasonForVisit, `%${input.search}%`),
            like(encounter.vidaCode, `%${input.search}%`)
          )
        : undefined,
    ].filter((filter) => filter !== undefined);
    const where = filters.length > 0 ? and(...filters) : undefined;
    const sortColumn = encounter[input.sortBy];
    const orderBy =
      input.sortDirection === "asc" ? asc(sortColumn) : desc(sortColumn);

    const [encounters, totalRows] = await Promise.all([
      context.db
        .select()
        .from(encounter)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(encounter).where(where),
    ]);

    const result = {
      encounters,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.ENCOUNTERS_READ, {
      entityType: "encounter",
      entityId: input.siteId ?? input.patientId ?? null,
      patientId: input.patientId ?? null,
      encounterId: null,
    });

    return result;
  });

const updateEncounterProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_WRITE
)
  .input(updateEncounterSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.ENCOUNTERS_WRITE,
      (input) => (input as z.infer<typeof updateEncounterSchema>).id
    )
  )
  .output(encounterSchema)
  .handler(async ({ context, input }) => {
    const { id, ...data } = input;

    if (Object.keys(data).length === 0) {
      throw new ORPCError("BAD_REQUEST", {
        message: "No encounter fields were provided to update.",
      });
    }

    const [existingEncounter] = await context.db
      .select({ encounterType: encounter.encounterType })
      .from(encounter)
      .where(eq(encounter.id, id))
      .limit(1);

    if (!existingEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    const nextEncounterType =
      data.encounterType ?? existingEncounter.encounterType;
    if (nextEncounterType === "clinical") {
      await validateEncounterRipsFields(context.db, data);
    }

    const [updatedEncounter] = await context.db
      .update(encounter)
      .set(data)
      .where(eq(encounter.id, id))
      .returning();

    if (!updatedEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    return updatedEncounter;
  });

/**
 * Cerrar la atención cierra también la cita que la originó (`appointment.encounterId`).
 *
 * Sin esto la cita se quedaba «en sala» y había que marcarla a mano: el
 * contador de atendidas dependía de disciplina manual, no del sistema. UPDATE
 * condicional (mismo patrón que `appointments.cancel`): solo avanza desde
 * estados no terminales, así una cita cancelada o marcada como inasistencia
 * no se pisa, y es idempotente (un segundo cierre no hace nada). Reutiliza los
 * hooks existentes de `appointments.complete` (anular avisos pendientes +
 * auditoría `appointment.complete`); no se encola aviso de finalización.
 *
 * Divergencia intencional vs `appointments.complete`: ese endpoint exige
 * check-in previo (`checked-in`/`in-progress`) porque lo acciona el mostrador;
 * aquí el cierre clínico ES la evidencia de que la atención ocurrió, así que
 * avanza desde cualquier estado no terminal. El cierre exige
 * `encounters.write` + alcance de encuentro (superconjunto de lo que pide
 * `appointments.complete`: `patients.write` + alcance de paciente/sede), de
 * modo que quien puede cerrar podía completar a mano de todos modos.
 *
 * El `patientId` en el WHERE es defensa en profundidad: el vínculo
 * cita↔atención ya viene autorizado por el `encounterScopedProcedure`, pero
 * así un `encounterId` reutilizado entre pacientes nunca completa la cita
 * ajena.
 */
async function advanceAppointmentForEncounter(
  context: Context,
  closedEncounter: { id: string; patientId: string }
): Promise<{ id: string } | null> {
  const [advanced] = await context.db
    .update(appointment)
    .set({ status: "completed" })
    .where(
      and(
        eq(appointment.encounterId, closedEncounter.id),
        eq(appointment.patientId, closedEncounter.patientId),
        notInArray(appointment.status, ["cancelled", "completed", "no-show"])
      )
    )
    .returning({ id: appointment.id });

  return advanced ?? null;
}

const closeEncounterResponseSchema = encounterSchema.extend({
  appointmentAdvanced: z.boolean(),
});

const closeEncounterProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_WRITE
)
  .input(closeEncounterSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.ENCOUNTERS_WRITE,
      (input) => (input as z.infer<typeof closeEncounterSchema>).id
    )
  )
  .output(closeEncounterResponseSchema)
  .handler(async ({ context, input }) => {
    const [closedEncounter] = await context.db
      .update(encounter)
      .set({
        endedAt: input.endedAt,
        status: input.status,
      })
      .where(eq(encounter.id, input.id))
      .returning();

    if (!closedEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    // El cierre clínico ya quedó guardado y es el acto importante: si avanzar
    // la cita falla, no se revierte (la cita se completa a mano después).
    // El try cubre SOLO el UPDATE de la cita (única operación que puede
    // lanzar: los wrappers safe de abajo nunca lanzan). Ante fallo se audita
    // y se devuelve `appointmentAdvanced: false` para que el cliente lo vea.
    let advanced: { id: string } | null;
    try {
      advanced = await advanceAppointmentForEncounter(context, closedEncounter);
    } catch {
      recordAuditEventSafe(context, {
        actionCode: "appointment.complete",
        entityId: closedEncounter.id,
        entityType: "appointment",
        patientId: closedEncounter.patientId,
        reasonCode: "encounter_close_advance_failed",
        resultCode: "failed",
      });
      return { ...closedEncounter, appointmentAdvanced: false };
    }

    if (!advanced) {
      return { ...closedEncounter, appointmentAdvanced: false };
    }

    // La atención terminó: ningún aviso pendiente de esta cita aplica ya.
    await cancelPendingNotificationsSafe(context, advanced.id);

    recordAuditEventSafe(context, {
      actionCode: "appointment.complete",
      entityId: advanced.id,
      entityType: "appointment",
      patientId: closedEncounter.patientId,
      resultCode: "success",
    });

    return { ...closedEncounter, appointmentAdvanced: true };
  });

const deleteEncounterProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_WRITE
)
  .input(deleteEncounterSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.ENCOUNTERS_WRITE,
      (input) => (input as z.infer<typeof deleteEncounterSchema>).id
    )
  )
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(encounter)
      .where(eq(encounter.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    await context.db.delete(encounter).where(eq(encounter.id, input.id));
    return true;
  });

export interface EncountersRouter extends Record<string, AnyRouter> {
  close: typeof closeEncounterProcedure;
  create: typeof createEncounterProcedure;
  delete: typeof deleteEncounterProcedure;
  get: typeof getEncounterProcedure;
  list: typeof listEncountersProcedure;
  update: typeof updateEncounterProcedure;
}

export const encountersRouter: EncountersRouter = {
  close: closeEncounterProcedure,
  create: createEncounterProcedure,
  delete: deleteEncounterProcedure,
  get: getEncounterProcedure,
  list: listEncountersProcedure,
  update: updateEncounterProcedure,
};
