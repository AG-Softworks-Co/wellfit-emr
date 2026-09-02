import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import {
  appointment,
  appointmentType,
  appointmentWaitlist,
  practitioner,
  practitionerRole,
} from "@wellfit-emr/db/schema/clinical";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import type { Context } from "../context";
import { enqueueNotificationSafe } from "../notifications/enqueue";
import {
  localDateKey,
  summarizeWaitlist,
  waitedDays,
} from "../scheduling/waitlist";
import {
  loadWaitlistEntries,
  OPEN_WAITLIST_STATUSES,
  rowToWaitlistEntry,
  toWaitlistEntryDisplay,
  waitlistEntrySchema,
} from "../scheduling/waitlist-entries";
import { recordAuditEventSafe } from "../security/audit";
import { requirePatientAccess, requireSiteAccess } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  patientScopedProcedure,
  permissionProcedure,
  siteScopedProcedure,
} from "../security/procedures";
import type { RbacDatabase } from "../security/rbac-sync";
import {
  collectBookingIssues,
  PAST_TOLERANCE_MS,
  requireOverridePermission,
} from "./appointments";

const idSchema = z.string().min(1);
/** «AAAA-MM-DD» con calendario real: el regex solo no tumba «2026-02-30». */
const dateKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) => {
      const [year, month, day] = value.split("-").map(Number);
      if (!(year && month && day)) {
        return false;
      }
      if (month < 1 || month > 12) {
        return false;
      }
      return day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
    },
    { message: "Fecha no válida (AAAA-MM-DD)." }
  );
const WAITLIST_ENTITY = "appointment_waitlist";

const modalitySchema = z.enum(["presencial", "telemedicina", "domiciliaria"]);

const waitlistStatsSchema = z.object({
  averageWaitDays: z.number(),
  longestWaitDays: z.number(),
  priority: z.number(),
  total: z.number(),
});

const addSchema = z.object({
  earliestDate: dateKeySchema.nullable().optional(),
  latestDate: dateKeySchema.nullable().optional(),
  modality: modalitySchema.default("presencial"),
  notes: z.string().min(1).max(280).nullable().optional(),
  patientId: idSchema,
  practitionerId: idSchema.nullable().optional(),
  priority: z.enum(["normal", "priority"]).default("normal"),
  reason: z.string().min(1).max(500),
  siteId: idSchema,
  specialtyCode: idSchema.nullable().optional(),
  specialtyName: z.string().min(1).nullable().optional(),
});

const UNIQUE_VIOLATION_PATTERN = /unique constraint failed/i;

function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return (
    code === "SQLITE_CONSTRAINT_UNIQUE" ||
    UNIQUE_VIOLATION_PATTERN.test(error.message)
  );
}

/**
 * El profesional debe existir, estar activo y atender en la sede: una espera
 * «con el Dr. X» que no trabaja ahí nunca se va a poder agendar.
 */
async function requirePractitionerInSite(
  db: Pick<RbacDatabase, "select">,
  practitionerId: string,
  siteId: string
): Promise<void> {
  const [found] = (await db
    .select()
    .from(practitioner)
    .where(eq(practitioner.id, practitionerId))
    .limit(1)) as Array<{ active: boolean }>;

  if (!found?.active) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Profesional no válido.",
    });
  }

  const [role] = (await db
    .select({ id: practitionerRole.id })
    .from(practitionerRole)
    .where(
      and(
        eq(practitionerRole.practitionerId, practitionerId),
        eq(practitionerRole.siteId, siteId)
      )
    )
    .limit(1)) as unknown[];

  if (!role) {
    throw new ORPCError("BAD_REQUEST", {
      message: "El profesional no atiende en esta sede.",
    });
  }
}

/**
 * Inscribe al paciente en la lista de espera.
 *
 * Se rechaza si ya está esperando en la misma sede: la lista pierde todo su
 * valor como medida de demanda si el mismo paciente aparece cinco veces por
 * haber llamado cinco días seguidos. El pre-chequeo da el mensaje amable y el
 * índice único parcial `(patient_id, site_id) WHERE status IN
 * ('waiting','offered')` cierra la carrera de doble-add concurrente.
 */
const addProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(addSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as z.infer<typeof addSchema>).patientId
    )
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as z.infer<typeof addSchema>).siteId
    )
  )
  .output(waitlistEntrySchema)
  .handler(async ({ context, input }) => {
    if (
      input.earliestDate &&
      input.latestDate &&
      input.earliestDate > input.latestDate
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "La fecha final de la ventana debe ser posterior al inicio.",
      });
    }

    if (input.practitionerId) {
      await requirePractitionerInSite(
        context.db,
        input.practitionerId,
        input.siteId
      );
    }

    const [duplicate] = await context.db
      .select({ id: appointmentWaitlist.id })
      .from(appointmentWaitlist)
      .where(
        and(
          eq(appointmentWaitlist.patientId, input.patientId),
          eq(appointmentWaitlist.siteId, input.siteId),
          inArray(appointmentWaitlist.status, [...OPEN_WAITLIST_STATUSES])
        )
      )
      .limit(1);

    if (duplicate) {
      throw new ORPCError("CONFLICT", {
        message:
          "Este paciente ya está en la lista de espera de esta sede. Actualice la solicitud existente en vez de crear otra.",
      });
    }

    const id = crypto.randomUUID();
    const requestedAt = new Date();

    try {
      await context.db.insert(appointmentWaitlist).values({
        createdBy: context.session.user.id,
        earliestDate: input.earliestDate ?? null,
        id,
        latestDate: input.latestDate ?? null,
        modality: input.modality,
        notes: input.notes ?? null,
        patientId: input.patientId,
        practitionerId: input.practitionerId ?? null,
        priority: input.priority,
        reason: input.reason,
        requestedAt,
        siteId: input.siteId,
        specialtyCode: input.specialtyCode ?? null,
        specialtyName: input.specialtyName ?? null,
        status: "waiting",
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ORPCError("CONFLICT", {
          message:
            "Este paciente ya está en la lista de espera de esta sede. Actualice la solicitud existente en vez de crear otra.",
        });
      }
      throw error;
    }

    recordAuditEventSafe(context, {
      actionCode: "scheduling.waitlist.add",
      entityType: WAITLIST_ENTITY,
      entityId: id,
      patientId: input.patientId,
      resultCode: "success",
    });

    const [created] = await loadWaitlistEntries(context.db, { id });
    if (!created) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "No se pudo leer la solicitud recién creada.",
      });
    }
    return toWaitlistEntryDisplay(created, new Date());
  });

const listProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(
    z.object({
      onlyOpen: z.boolean().default(true),
      priority: z.enum(["normal", "priority"]).optional(),
      siteId: idSchema,
      specialtyCode: idSchema.optional(),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      entries: z.array(waitlistEntrySchema),
      stats: waitlistStatsSchema,
    })
  )
  .handler(async ({ context, input }) => {
    const rows = await loadWaitlistEntries(context.db, input);
    const now = new Date();
    const entries = rows.map((row) => toWaitlistEntryDisplay(row, now));

    return {
      entries,
      stats: summarizeWaitlist(entries.map(rowToWaitlistEntry), now),
    };
  });

/**
 * Carga la solicitud y autoriza sin revelar existencia: ante fallo de auth se
 * responde `NOT_FOUND` genérico (anti-enumeración), nunca `FORBIDDEN`. El
 * chequeo de estado abierto va DESPUÉS de autorizar, por el mismo motivo.
 */
async function requireOpenEntry(context: Context, id: string) {
  const [entry] = await context.db
    .select({
      notes: appointmentWaitlist.notes,
      patientId: appointmentWaitlist.patientId,
      siteId: appointmentWaitlist.siteId,
      status: appointmentWaitlist.status,
    })
    .from(appointmentWaitlist)
    .where(eq(appointmentWaitlist.id, id))
    .limit(1);

  if (!entry) {
    throw new ORPCError("NOT_FOUND", { message: "Solicitud no encontrada." });
  }

  try {
    await requirePatientAccess(context, entry.patientId, "write");
    await requireSiteAccess(context, entry.siteId, PERMISSIONS.PATIENTS_WRITE);
  } catch (error) {
    if (error instanceof ORPCError && error.code === "FORBIDDEN") {
      throw new ORPCError("NOT_FOUND", {
        message: "Solicitud no encontrada.",
      });
    }
    throw error;
  }

  if (
    !(OPEN_WAITLIST_STATUSES as readonly string[]).includes(entry.status ?? "")
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Esta solicitud de lista de espera ya está cerrada.",
    });
  }

  return entry;
}

/**
 * Marca la solicitud como ofrecida: el mostrador llamó al paciente con un cupo
 * concreto. Es solo una marca (`offeredAt`) — el cupo no se reserva ni se
 * materializa; si el paciente acepta, se agenda con `bookFromWaitlist`.
 * Re-ofrecer es idempotente (solo refresca `offeredAt`) y la nota nueva se
 * ANEXA a las previas, nunca las sobrescribe.
 */
const offerProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(
    z.object({ id: idSchema, note: z.string().min(1).max(280).optional() })
  )
  .output(waitlistEntrySchema)
  .handler(async ({ context, input }) => {
    const entry = await requireOpenEntry(context, input.id);

    const previous = entry.notes?.trim() ? entry.notes : null;
    let appended: string | null = null;
    if (input.note != null) {
      appended = previous ? `${previous}\n— ${input.note}` : input.note;
    }

    await context.db
      .update(appointmentWaitlist)
      .set({
        // Sin nota nueva solo se refresca el ofrecimiento (re-offer
        // idempotente); con nota se anexa, nunca se sobrescribe.
        ...(appended === null ? {} : { notes: appended }),
        offeredAt: new Date(),
        status: "offered",
      })
      .where(eq(appointmentWaitlist.id, input.id));

    recordAuditEventSafe(context, {
      actionCode: "scheduling.waitlist.offer",
      entityType: WAITLIST_ENTITY,
      entityId: input.id,
      patientId: entry.patientId,
      resultCode: "success",
    });

    const [updated] = await loadWaitlistEntries(context.db, { id: input.id });
    if (!updated) {
      throw new ORPCError("NOT_FOUND", { message: "Solicitud no encontrada." });
    }
    return toWaitlistEntryDisplay(updated, new Date());
  });

/**
 * Agenda al paciente de la lista y cierra su solicitud.
 *
 * Pasa por el mismo hard-block transaccional que `appointments.create`
 * (`collectBookingIssues` + insert atómicos, CONFLICT estructurado, override
 * auditable): la lista de espera nunca puentea las reglas de la agenda. El
 * cierre de la solicitud lleva su propio guard de estado DENTRO de la
 * transacción (`UPDATE … WHERE status IN ('waiting','offered')` + returning):
 * si dos mostradores agendan la misma solicitud a la vez, el segundo ve 0
 * filas y recibe CONFLICT en vez de crear una segunda cita.
 */
const bookFromWaitlistProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(
    z.object({
      durationMinutes: z.number().int().min(5).max(480).optional(),
      id: idSchema,
      override: z.boolean().optional(),
      overrideReason: z.string().min(1).optional(),
      practitionerId: z.string().min(1).nullable().optional(),
      scheduledAt: z.coerce.date(),
      typeId: z.string().min(1).nullable().optional(),
    })
  )
  .output(
    z.object({
      appointmentId: z.string(),
      id: z.string(),
      scheduledAt: z.date(),
      waitedDays: z.number(),
      /** Aviso no bloqueante: el cupo sale de la ventana o cambia profesional. */
      warning: z.string().nullable(),
    })
  )
  .handler(async ({ context, input }) => {
    // Antes del lookup: no revelar existencia a quien ni siquiera puede forzar.
    await requireOverridePermission(context, input);
    const entry = await requireOpenEntry(context, input.id);

    const [full] = await context.db
      .select()
      .from(appointmentWaitlist)
      .where(eq(appointmentWaitlist.id, input.id))
      .limit(1);

    if (!full) {
      throw new ORPCError("NOT_FOUND", { message: "Solicitud no encontrada." });
    }

    const practitionerId = input.practitionerId ?? full.practitionerId ?? null;
    if (practitionerId) {
      await requirePractitionerInSite(context.db, practitionerId, full.siteId);
    }

    let durationMinutes = input.durationMinutes;
    if (input.typeId) {
      const [type] = await context.db
        .select()
        .from(appointmentType)
        .where(eq(appointmentType.id, input.typeId))
        .limit(1);
      if (!type?.active) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Tipo de cita no válido.",
        });
      }
      durationMinutes ??= type.defaultDurationMinutes;
    }
    durationMinutes ??= 30;

    if (
      !input.override &&
      input.scheduledAt.getTime() < Date.now() - PAST_TOLERANCE_MS
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "No se puede agendar una cita en el pasado.",
      });
    }

    // Aviso, no bloqueo: el mostrador puede agendar fuera de ventana o con
    // otro profesional si el paciente acepta (la modalidad no es input del
    // agendamiento — la cita v2 no la guarda— así que no hay nada que avisar).
    const bookingDay = localDateKey(input.scheduledAt);
    const warnings: string[] = [];
    if (full.earliestDate && bookingDay < full.earliestDate) {
      warnings.push(
        `El cupo es anterior a la ventana que pidió el paciente (desde ${full.earliestDate}).`
      );
    }
    if (full.latestDate && bookingDay > full.latestDate) {
      warnings.push(
        `El cupo sale de la ventana que pidió el paciente (hasta ${full.latestDate}).`
      );
    }
    if (
      full.practitionerId &&
      practitionerId &&
      practitionerId !== full.practitionerId
    ) {
      warnings.push("Se agenda con un profesional distinto al solicitado.");
    }
    const warning = warnings.length > 0 ? warnings.join(" ") : null;

    const bookingParams = {
      patientId: full.patientId,
      practitionerId,
      siteId: full.siteId,
      scheduledAt: input.scheduledAt,
      durationMinutes,
    };

    const appointmentId = crypto.randomUUID();
    await context.db.transaction(async (tx) => {
      if (!input.override) {
        const issues = await collectBookingIssues(tx, bookingParams);
        if (issues.length > 0) {
          throw new ORPCError("CONFLICT", {
            message:
              "El horario solicitado no está disponible (hard-block de agenda).",
            data: { issues },
          });
        }
      }

      await tx.insert(appointment).values({
        id: appointmentId,
        patientId: full.patientId,
        practitionerId,
        siteId: full.siteId,
        serviceUnitId: full.serviceUnitId ?? null,
        typeId: input.typeId ?? null,
        scheduledAt: input.scheduledAt,
        durationMinutes,
        status: "scheduled",
        reason: full.reason,
        notes: `Desde lista de espera · ${full.reason}`,
        createdBy: context.session.user.id,
      });

      // Guard de estado dentro de la tx: 0 filas = otro mostrador ya la
      // gestionó → CONFLICT y la tx revierte también la cita insertada.
      const [closed] = await tx
        .update(appointmentWaitlist)
        .set({
          resolutionReason: "Agendado desde la lista de espera",
          resolvedAt: new Date(),
          resultingAppointmentId: appointmentId,
          status: "booked",
        })
        .where(
          and(
            eq(appointmentWaitlist.id, input.id),
            inArray(appointmentWaitlist.status, [...OPEN_WAITLIST_STATUSES])
          )
        )
        .returning({ id: appointmentWaitlist.id });

      if (!closed) {
        throw new ORPCError("CONFLICT", {
          message:
            "La solicitud ya fue gestionada por otro usuario. Recargue la lista de espera.",
        });
      }
    });

    if (input.override) {
      recordAuditEventSafe(context, {
        actionCode: "appointment.override",
        entityId: appointmentId,
        entityType: "appointment",
        patientId: entry.patientId,
        reasonCode: input.overrideReason ?? null,
        resultCode: "success",
      });
    }
    recordAuditEventSafe(context, {
      actionCode: "scheduling.waitlist.book",
      entityType: "appointment",
      entityId: appointmentId,
      patientId: entry.patientId,
      resultCode: "success",
    });

    await enqueueNotificationSafe(context, {
      appointmentId,
      kind: "appointment_reminder",
    });

    return {
      appointmentId,
      id: input.id,
      scheduledAt: input.scheduledAt,
      waitedDays: waitedDays(new Date(full.requestedAt), new Date()),
      warning,
    };
  });

/**
 * Único cierre sin cita: el paciente desistió (`cancelled`) o la solicitud ya
 * no aplica (`expired`). Un solo `resolve` con outcome + reason — el
 * `cancelProcedure` separado era el mismo código con otro nombre.
 */
async function closeEntry(
  context: Context,
  input: { id: string; reason: string; status: "cancelled" | "expired" }
) {
  const entry = await requireOpenEntry(context, input.id);

  await context.db
    .update(appointmentWaitlist)
    .set({
      resolutionReason: input.reason,
      resolvedAt: new Date(),
      status: input.status,
    })
    .where(eq(appointmentWaitlist.id, input.id));

  recordAuditEventSafe(context, {
    actionCode:
      input.status === "expired"
        ? "scheduling.waitlist.expire"
        : "scheduling.waitlist.cancel",
    entityType: WAITLIST_ENTITY,
    entityId: input.id,
    patientId: entry.patientId,
    resultCode: "success",
  });

  const [updated] = await loadWaitlistEntries(context.db, { id: input.id });
  if (!updated) {
    throw new ORPCError("NOT_FOUND", { message: "Solicitud no encontrada." });
  }
  return toWaitlistEntryDisplay(updated, new Date());
}

const resolveProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(
    z.object({
      id: idSchema,
      resolutionReason: z.string().min(1).max(500),
      status: z.enum(["cancelled", "expired"]).default("cancelled"),
    })
  )
  .output(waitlistEntrySchema)
  .handler(async ({ context, input }) =>
    closeEntry(context, {
      id: input.id,
      reason: input.resolutionReason,
      status: input.status,
    })
  );

export interface WaitlistRouter extends Record<string, AnyRouter> {
  add: typeof addProcedure;
  bookFromWaitlist: typeof bookFromWaitlistProcedure;
  list: typeof listProcedure;
  offer: typeof offerProcedure;
  resolve: typeof resolveProcedure;
}

export const waitlistRouter: WaitlistRouter = {
  add: addProcedure,
  bookFromWaitlist: bookFromWaitlistProcedure,
  list: listProcedure,
  offer: offerProcedure,
  resolve: resolveProcedure,
};
