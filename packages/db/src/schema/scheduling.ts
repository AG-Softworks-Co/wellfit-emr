import { relations, sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import {
  appointment,
  patient,
  practitioner,
  serviceUnit,
  site,
} from "./clinical";

const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull();

const updatedAt = () =>
  integer("updated_at", { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .$onUpdate(() => new Date())
    .notNull();

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });
const requiredTimestamp = (name: string) =>
  integer(name, { mode: "timestamp_ms" }).notNull();

/**
 * Plantilla de disponibilidad (Maestro de Agenda). Define la parrilla horaria
 * recurrente de un profesional en una sede/consultorio; los slots concretos se
 * materializan en `availability_slot` mediante `scheduling.generateSlots`.
 */
export const availabilitySchedule = sqliteTable(
  "availability_schedule",
  {
    id: text("id").primaryKey(),
    /**
     * Null = parrilla del offering (servicio/especialidad) sin profesional fijo.
     */
    practitionerId: text("practitioner_id").references(() => practitioner.id),
    siteId: text("site_id")
      .notNull()
      .references(() => site.id),
    serviceUnitId: text("service_unit_id").references(() => serviceUnit.id),
    specialtyCode: text("specialty_code"),
    specialtyName: text("specialty_name"),
    /** Fecha local `YYYY-MM-DD` de inicio/fin de vigencia de la parrilla. */
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    /** Envolvente `HH:MM` de la jornada (primera apertura / último cierre). */
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    /**
     * Bloques de jornada del día, p. ej. mañana y tarde:
     * `[{"label":"Turno Mañana","startTime":"08:00","endTime":"13:00"}]`.
     */
    timeBlocksJson: text("time_blocks_json", { mode: "json" })
      .$type<{ label: string; startTime: string; endTime: string }[]>()
      .notNull(),
    slotDurationMinutes: integer("slot_duration_minutes").notNull().default(30),
    /** Minutos de desinfeccion/preparacion entre consultas. */
    bufferMinutes: integer("buffer_minutes").notNull().default(0),
    /** Dias activos codificados `0`=domingo … `6`=sabado, p. ej. `1,2,3,4,5`. */
    weekdays: text("weekdays").notNull().default("1,2,3,4,5"),
    /** `presencial` | `telemedicina` | `domiciliaria`. */
    modality: text("modality").notNull().default("presencial"),
    /**
     * El sobrecupo se permite salvo que se cierre a proposito.
     *
     * El valor por defecto era `false` y ademas nadie lo consultaba, asi que
     * `false` nunca significo nada. Al empezar a exigirlo habria bloqueado
     * todas las parrillas existentes — el mismo fallo que se acababa de
     * corregir. Se invierte el valor por defecto: excederse es posible, con
     * justificacion y con tope, y el Maestro de Agenda lo cierra en las
     * parrillas cuya capacidad es fisica y no se negocia (un quirofano, una
     * sala de procedimientos).
     */
    allowOverbooking: integer("allow_overbooking", { mode: "boolean" })
      .notNull()
      .default(true),
    /**
     * Minutos de antelacion minimos para que el cupo de una cita cancelada
     * vuelva a publicarse. Sin esto, cancelar diez minutos antes dejaba un
     * hueco que nadie iba a alcanzar a tomar y la agenda prometia una
     * disponibilidad falsa.
     */
    cancellationLeadMinutes: integer("cancellation_lead_minutes")
      .notNull()
      .default(120),
    /** Tope de sobrecupos por dia sobre esta parrilla. */
    maxOverbookingsPerDay: integer("max_overbookings_per_day")
      .notNull()
      .default(2),
    status: text("status").notNull().default("active"),
    notes: text("notes"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("availability_schedule_practitioner_idx").on(
      table.practitionerId,
      table.startDate
    ),
    index("availability_schedule_offering_idx").on(
      table.siteId,
      table.serviceUnitId,
      table.specialtyCode,
      table.startDate
    ),
    index("availability_schedule_site_idx").on(table.siteId, table.startDate),
    index("availability_schedule_status_idx").on(table.status, table.startDate),
  ]
);

/** Slot materializado: unidad reservable de la agenda. */
export const availabilitySlot = sqliteTable(
  "availability_slot",
  {
    id: text("id").primaryKey(),
    scheduleId: text("schedule_id").references(() => availabilitySchedule.id, {
      onDelete: "cascade",
    }),
    /** Null en cupos service-level hasta ASSIGN_AT_BOOKING. */
    practitionerId: text("practitioner_id").references(() => practitioner.id),
    siteId: text("site_id")
      .notNull()
      .references(() => site.id),
    serviceUnitId: text("service_unit_id").references(() => serviceUnit.id),
    specialtyCode: text("specialty_code"),
    specialtyName: text("specialty_name"),
    startAt: requiredTimestamp("start_at"),
    endAt: requiredTimestamp("end_at"),
    durationMinutes: integer("duration_minutes").notNull(),
    modality: text("modality").notNull().default("presencial"),
    /** `available` | `booked` | `blocked` | `cancelled`. */
    status: text("status").notNull().default("available"),
    appointmentId: text("appointment_id").references(() => appointment.id, {
      onDelete: "set null",
    }),
    patientId: text("patient_id").references(() => patient.id),
    blockedByExceptionId: text("blocked_by_exception_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("availability_slot_practitioner_start_idx").on(
      table.practitionerId,
      table.startAt
    ),
    index("availability_slot_offering_start_idx").on(
      table.siteId,
      table.serviceUnitId,
      table.specialtyCode,
      table.startAt
    ),
    index("availability_slot_site_start_idx").on(table.siteId, table.startAt),
    index("availability_slot_status_start_idx").on(table.status, table.startAt),
    index("availability_slot_schedule_idx").on(table.scheduleId),
    index("availability_slot_appointment_idx").on(table.appointmentId),
  ]
);

/**
 * Excepcion/bloqueo de agenda: feriado, vacaciones, capacitacion o
 * mantenimiento. `practitionerId` nulo aplica a todos los profesionales de la sede.
 */
export const scheduleException = sqliteTable(
  "schedule_exception",
  {
    id: text("id").primaryKey(),
    practitionerId: text("practitioner_id").references(() => practitioner.id),
    siteId: text("site_id")
      .notNull()
      .references(() => site.id),
    /** `holiday` | `vacation` | `training` | `maintenance` | `sick_leave` | `other`. */
    exceptionType: text("exception_type").notNull(),
    startAt: requiredTimestamp("start_at"),
    endAt: requiredTimestamp("end_at"),
    reason: text("reason").notNull(),
    /**
     * Agrupa las excepciones creadas de una vez: las ocurrencias de un bloqueo
     * recurrente, o los feriados de un ano. Permite liberarlas juntas y
     * mostrarlas como una sola cosa en vez de como cincuenta bloqueos sueltos.
     */
    seriesId: text("series_id"),
    /** Frase que describe la repeticion: «Cada semana, viernes, de 15:00 a 16:00». */
    recurrenceLabel: text("recurrence_label"),
    /** Citas afectadas y slots bloqueados al aplicar la excepcion. */
    affectedAppointments: integer("affected_appointments").notNull().default(0),
    blockedSlots: integer("blocked_slots").notNull().default(0),
    status: text("status").notNull().default("active"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    releasedAt: timestamp("released_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("schedule_exception_site_start_idx").on(table.siteId, table.startAt),
    index("schedule_exception_practitioner_start_idx").on(
      table.practitionerId,
      table.startAt
    ),
    index("schedule_exception_status_idx").on(table.status, table.startAt),
    index("schedule_exception_series_idx").on(table.seriesId),
  ]
);

export const availabilityScheduleRelations = relations(
  availabilitySchedule,
  ({ one, many }) => ({
    practitioner: one(practitioner, {
      fields: [availabilitySchedule.practitionerId],
      references: [practitioner.id],
    }),
    site: one(site, {
      fields: [availabilitySchedule.siteId],
      references: [site.id],
    }),
    serviceUnit: one(serviceUnit, {
      fields: [availabilitySchedule.serviceUnitId],
      references: [serviceUnit.id],
    }),
    slots: many(availabilitySlot),
  })
);

export const availabilitySlotRelations = relations(
  availabilitySlot,
  ({ one }) => ({
    schedule: one(availabilitySchedule, {
      fields: [availabilitySlot.scheduleId],
      references: [availabilitySchedule.id],
    }),
    practitioner: one(practitioner, {
      fields: [availabilitySlot.practitionerId],
      references: [practitioner.id],
    }),
    site: one(site, {
      fields: [availabilitySlot.siteId],
      references: [site.id],
    }),
    serviceUnit: one(serviceUnit, {
      fields: [availabilitySlot.serviceUnitId],
      references: [serviceUnit.id],
    }),
    appointment: one(appointment, {
      fields: [availabilitySlot.appointmentId],
      references: [appointment.id],
    }),
    patient: one(patient, {
      fields: [availabilitySlot.patientId],
      references: [patient.id],
    }),
  })
);

export const scheduleExceptionRelations = relations(
  scheduleException,
  ({ one }) => ({
    practitioner: one(practitioner, {
      fields: [scheduleException.practitionerId],
      references: [practitioner.id],
    }),
    site: one(site, {
      fields: [scheduleException.siteId],
      references: [site.id],
    }),
  })
);

/**
 * Lista de espera: la peticion de cita que hoy no tiene cupo.
 *
 * Sin esta tabla, cuando la agenda esta llena no queda rastro de que el
 * paciente pidio la consulta. Se pierde la demanda real —que es justo lo que
 * una IPS necesita para dimensionar su oferta— y no hay a quien llamar cuando
 * un cupo se libera.
 *
 * `requestedAt` es ademas el origen del indicador de oportunidad: el tiempo
 * entre que el paciente pide y es atendido es lo que audita el ministerio.
 */
export const appointmentWaitlist = sqliteTable(
  "appointment_waitlist",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id),
    siteId: text("site_id")
      .notNull()
      .references(() => site.id),
    /** `null` = le sirve cualquier profesional de la especialidad. */
    practitionerId: text("practitioner_id").references(() => practitioner.id),
    serviceUnitId: text("service_unit_id").references(() => serviceUnit.id),
    specialtyCode: text("specialty_code"),
    specialtyName: text("specialty_name"),
    modality: text("modality").notNull().default("presencial"),
    /** `priority` se atiende antes que `normal` a igualdad de espera. */
    priority: text("priority").notNull().default("normal"),
    reason: text("reason").notNull(),
    notes: text("notes"),
    /** Ventana en la que el paciente puede asistir («AAAA-MM-DD»). */
    earliestDate: text("earliest_date"),
    latestDate: text("latest_date"),
    status: text("status").notNull().default("waiting"),
    /** Momento en que el paciente pidio la cita: base de la oportunidad. */
    requestedAt: requiredTimestamp("requested_at"),
    offeredSlotId: text("offered_slot_id"),
    offeredAt: timestamp("offered_at"),
    resolvedAt: timestamp("resolved_at"),
    resolutionReason: text("resolution_reason"),
    resultingAppointmentId: text("resulting_appointment_id").references(
      () => appointment.id,
      { onDelete: "set null" }
    ),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("appointment_waitlist_site_status_idx").on(
      table.siteId,
      table.status,
      table.requestedAt
    ),
    index("appointment_waitlist_patient_idx").on(table.patientId, table.status),
    index("appointment_waitlist_specialty_idx").on(
      table.specialtyCode,
      table.status
    ),
  ]
);

export const appointmentWaitlistRelations = relations(
  appointmentWaitlist,
  ({ one }) => ({
    patient: one(patient, {
      fields: [appointmentWaitlist.patientId],
      references: [patient.id],
    }),
    practitioner: one(practitioner, {
      fields: [appointmentWaitlist.practitionerId],
      references: [practitioner.id],
    }),
    site: one(site, {
      fields: [appointmentWaitlist.siteId],
      references: [site.id],
    }),
  })
);
