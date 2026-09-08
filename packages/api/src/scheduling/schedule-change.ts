import type { PlannedSlot } from "./slot-generation";

/**
 * Cambiar el horario de un profesional cuando ya hay pacientes citados.
 *
 * Hasta ahora la única forma de mover una jornada era borrar la parrilla y
 * rehacerla, y borrar está prohibido si hay citas: en la práctica, un horario
 * con una sola cita agendada quedaba congelado para siempre. Pero rehacer los
 * cupos a ciegas es peor — dejaría citas colgando en horas que el profesional
 * ya no atiende, y nadie se enteraría hasta que el paciente se presentara.
 *
 * Este módulo compara la parrilla vigente con la propuesta y separa tres
 * grupos: los cupos libres que sobran (se pueden borrar sin más), los que
 * faltan (se crean) y las **citas que se quedarían fuera del nuevo horario**,
 * que son las que obligan a decidir a una persona.
 *
 * Módulo puro: quien lee y escribe en base es el router.
 */

export interface BookedSlotRef {
  appointmentId: string | null;
  durationMinutes: number;
  patientName: string;
  slotId: string;
  startAt: Date;
}

export interface FreeSlotRef {
  slotId: string;
  startAt: Date;
}

export interface ScheduleChangePlan {
  /** Citas que el nuevo horario ya no cubre. Requieren decisión humana. */
  orphanedAppointments: BookedSlotRef[];
  /** Cupos ocupados que el nuevo horario sí mantiene. */
  preservedAppointments: number;
  /** Cupos libres que el nuevo horario no contempla: se eliminan. */
  removedSlotIds: string[];
  /** Cupos del nuevo horario que todavía no existen: se crean. */
  slotsToCreate: PlannedSlot[];
}

/** Clave estable de un cupo: su instante de inicio al minuto. */
function keyOf(startAt: Date): number {
  return Math.floor(startAt.getTime() / 60_000);
}

/**
 * Una cita se conserva si el nuevo plan tiene un cupo que empieza a la misma
 * hora. No se intenta encajarla en un hueco cercano a propósito: mover la cita
 * de un paciente sin avisarle es peor que decir que hay que reprogramarla.
 */
export function planScheduleChange(input: {
  bookedSlots: readonly BookedSlotRef[];
  freeSlots: readonly FreeSlotRef[];
  plannedSlots: readonly PlannedSlot[];
}): ScheduleChangePlan {
  const plannedKeys = new Set(input.plannedSlots.map((s) => keyOf(s.startAt)));
  const existingKeys = new Set([
    ...input.freeSlots.map((s) => keyOf(s.startAt)),
    ...input.bookedSlots.map((s) => keyOf(s.startAt)),
  ]);

  const orphanedAppointments = input.bookedSlots.filter(
    (slot) => !plannedKeys.has(keyOf(slot.startAt))
  );

  return {
    orphanedAppointments,
    removedSlotIds: input.freeSlots
      .filter((slot) => !plannedKeys.has(keyOf(slot.startAt)))
      .map((slot) => slot.slotId),
    slotsToCreate: input.plannedSlots.filter(
      (slot) => !existingKeys.has(keyOf(slot.startAt))
    ),
    preservedAppointments:
      input.bookedSlots.length - orphanedAppointments.length,
  };
}

/**
 * Resumen para la confirmación: dice en una frase qué va a pasar, para que
 * quien pulsa «Aplicar» sepa lo que está aceptando.
 */
export function describeScheduleChange(plan: ScheduleChangePlan): string {
  const partes = [
    `${plan.slotsToCreate.length} cupos nuevos`,
    `${plan.removedSlotIds.length} cupos libres retirados`,
  ];

  if (plan.preservedAppointments > 0) {
    partes.push(`${plan.preservedAppointments} citas conservadas`);
  }
  if (plan.orphanedAppointments.length > 0) {
    partes.push(
      `${plan.orphanedAppointments.length} citas quedarían fuera del nuevo horario`
    );
  }

  return partes.join(" · ");
}

/**
 * Ventana de aplicación del cambio.
 *
 * Cambiar la parrilla «desde el lunes en adelante» no puede reescribir las
 * semanas ya transcurridas: esos cupos son historia y sus citas ya ocurrieron.
 * Acotar el plan a una ventana deja intacto todo lo que queda fuera de ella —
 * ni se borran cupos viejos ni se declaran huérfanas citas del pasado.
 */
export interface ChangeWindow {
  /** Instante inclusive desde el que aplica el cambio. `null` = sin límite. */
  from: Date | null;
  /** Instante exclusivo hasta el que aplica el cambio. `null` = sin límite. */
  until: Date | null;
}

/**
 * Una ventana con el fin antes del inicio no selecciona nada: el cambio se
 * aplicaba «correctamente» sobre cero cupos y la pantalla decia que no habia
 * nada que hacer. Es un error de quien la pide, no un resultado.
 */
export function assertValidChangeWindow(window: ChangeWindow): void {
  if (
    window.from &&
    window.until &&
    window.until.getTime() <= window.from.getTime()
  ) {
    throw new Error(
      "La fecha final de la ventana debe ser posterior a la inicial."
    );
  }
}

export function isWithinChangeWindow(
  startAt: Date,
  window: ChangeWindow
): boolean {
  if (window.from && startAt.getTime() < window.from.getTime()) {
    return false;
  }
  if (window.until && startAt.getTime() >= window.until.getTime()) {
    return false;
  }
  return true;
}

/** Filtra cupos existentes y planificados a la ventana de aplicación. */
export function scopeToChangeWindow<T extends { startAt: Date }>(
  rows: readonly T[],
  window: ChangeWindow
): T[] {
  return rows.filter((row) => isWithinChangeWindow(row.startAt, window));
}

/** Fila de cupo que la desactivacion necesita clasificar. */
export interface DeactivationSlotRow {
  appointmentId: string | null;
  firstName?: string | null;
  lastName1?: string | null;
  slotId: string;
  startAt: Date;
  status: string;
}

export interface DeactivationPlan {
  affectedAppointments: Array<{
    appointmentId: string | null;
    patientName: string;
    startAt: Date;
  }>;
  freeSlotIds: string[];
  pastSlotsPreserved: number;
  summary: string;
}

/**
 * Reparte los cupos de una parrilla al desactivarla desde `boundary`.
 *
 * La invariante que sostiene todo: **un cupo `booked` nunca entra en
 * `freeSlotIds`**. Desactivar retira oferta, no cancela citas ya hechas; la
 * cita agendada se reporta para que alguien la reprograme a mano. Los cupos
 * anteriores al corte quedan intactos para no reescribir el pasado.
 */
export function buildDeactivationPlan(
  slotRows: DeactivationSlotRow[],
  boundary: Date
): DeactivationPlan {
  const inScope = slotRows.filter(
    (row) => row.startAt.getTime() >= boundary.getTime()
  );

  const affectedAppointments = inScope
    .filter((row) => row.status === "booked")
    .map((row) => ({
      appointmentId: row.appointmentId,
      patientName:
        [row.firstName, row.lastName1].filter(Boolean).join(" ") || "Paciente",
      startAt: row.startAt,
    }))
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());

  const freeSlotIds = inScope
    .filter((row) => row.status === "available")
    .map((row) => row.slotId);

  const pastSlotsPreserved = slotRows.length - inScope.length;

  const partes = [`${freeSlotIds.length} cupos libres se retiran`];
  if (affectedAppointments.length > 0) {
    partes.push(
      `${affectedAppointments.length} citas agendadas siguen en pie y deben reprogramarse`
    );
  }
  if (pastSlotsPreserved > 0) {
    partes.push(`${pastSlotsPreserved} cupos anteriores se conservan`);
  }

  return {
    affectedAppointments,
    freeSlotIds,
    pastSlotsPreserved,
    summary: partes.join(" · "),
  };
}
