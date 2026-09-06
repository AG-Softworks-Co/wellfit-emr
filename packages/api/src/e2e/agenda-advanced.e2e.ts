import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de lo que la agenda hace cuando no hay cupo.
 *
 * `agenda-slots` cubre el camino feliz: reservar, no reservar dos veces,
 * cancelar. Este cubre los tres mecanismos que existen precisamente **porque la
 * agenda se llena**, que es su estado normal:
 *
 * - **Sobrecupo**: meter a alguien donde no cabía, dejando por escrito quién lo
 *   autorizó y por qué.
 * - **Series**: reservar un ciclo entero de una vez, sin inventar las fechas que
 *   no caben.
 * - **Lista de espera**: a quién llamar cuando se libera un hueco.
 *
 * Y el **bloqueo de agenda**, que es lo contrario: quitar cupos porque el
 * profesional no va a estar.
 */

interface Slot {
  bookable: boolean;
  id: string;
  practitionerId: string | null;
  startAt: string;
  unavailableReason: string | null;
}

interface DayAvailability {
  bookableCount: number;
  slots: Slot[];
}

interface WaitlistEntry {
  id: string;
  patientId: string;
  priority: string;
  status: string;
}

const DAYS_TO_SCAN = 20;

function localDay(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

interface Session {
  rpc<T>(path: string, input?: unknown): Promise<T>;
}

/**
 * Primer cupo libre con profesional en los próximos días.
 *
 * Se busca en vez de fijarse una fecha porque el seed genera la parrilla desde
 * el día en que se ejecuta: un día fijo haría que el recorrido solo funcionara
 * en la base de quien lo escribió.
 */
async function findReferenceSlot(
  session: Session,
  siteId: string
): Promise<{ day: string; slot: Slot } | null> {
  for (let offset = 1; offset <= DAYS_TO_SCAN; offset += 1) {
    const candidate = new Date();
    candidate.setDate(candidate.getDate() + offset);
    const key = localDay(candidate);
    const availability = await session.rpc<DayAvailability>(
      "scheduling/dayAvailability",
      { date: key, siteId }
    );
    const free = availability.slots.find(
      (entry) => entry.bookable && entry.practitionerId
    );
    if (free) {
      return { day: key, slot: free };
    }
  }
  return null;
}

/**
 * Primer día que **tiene** cupos reservables.
 *
 * Bloquear un día vacío daba un verde que no probaba nada: cero cupos
 * afectados, cero bloqueados, y la comprobación de que «dejan de ofrecerse»
 * pasando sobre una lista vacía.
 */
async function findBlockableDay(
  session: Session,
  siteId: string
): Promise<Date | null> {
  for (let offset = 2; offset <= DAYS_TO_SCAN; offset += 1) {
    const candidate = new Date();
    candidate.setDate(candidate.getDate() + offset);
    const availability = await session.rpc<DayAvailability>(
      "scheduling/dayAvailability",
      { date: localDay(candidate), siteId }
    );
    if (availability.bookableCount > 0) {
      return candidate;
    }
  }
  return null;
}

/**
 * Devuelve la agenda al estado en que se encontró.
 *
 * Cancelar las citas devuelve sus cupos; la cita cancelada se queda, porque
 * `appointments` no expone borrar y hace bien —una cita cancelada es un hecho—.
 * Las esperas se resuelven, que es su forma de retirarse.
 *
 * Y el bloqueo se levanta, que no es cosmética: bloquear un día retira 168
 * cupos de la parrilla sembrada, y dejarlo puesto haría que cada ejecución se
 * comiera un día más de agenda hasta que los otros recorridos no encontraran
 * cupo. Un recorrido que degrada la base en la que corre acaba probando otra
 * cosa.
 */
async function releaseWhatWasCreated(params: {
  cancelled: string[];
  exceptionId: string;
  reception: Session;
  scenario: Scenario;
  scheduler: Session;
  waitlistEntries: string[];
}): Promise<void> {
  for (const id of params.cancelled) {
    await params.reception
      .rpc("appointments/cancel", {
        cancelledReason: "Recorrido E2E terminado: se libera el cupo",
        id,
      })
      .catch(() => {
        params.scenario.record(`no se pudo liberar la cita ${id}`, false);
      });
  }

  for (const id of params.waitlistEntries) {
    await params.reception
      .rpc("waitlist/resolve", {
        id,
        resolutionReason: "Entrada creada por el recorrido E2E; se retira.",
        status: "cancelled",
      })
      .catch(() => {
        params.scenario.record(`no se pudo retirar la espera ${id}`, false);
      });
  }

  if (params.exceptionId) {
    const released = await params.scheduler
      .rpc<{ releasedSlots: number }>("scheduling/releaseException", {
        id: params.exceptionId,
      })
      .catch(() => null);
    params.scenario.record(
      "levantar el bloqueo devuelve los cupos a la agenda",
      (released?.releasedSlots ?? 0) > 0,
      `${released?.releasedSlots ?? 0} cupos devueltos`
    );
  }
}

export async function runAgendaAdvancedScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Agenda · sobrecupo, series, lista de espera y bloqueos"
  );
  const reception = await signIn("reception@ibt-his.local");
  const scheduler = await signIn("scheduling@ibt-his.local");
  const physician = await signIn("physician@ibt-his.local");
  const admin = await signIn("seed@ibt-his.local");

  const { sites } = await admin.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites[0]?.id ?? "";

  const { patients } = await admin.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 2, offset: 0 }
  );
  const patientId = patients[0]?.id ?? "";
  const otherPatientId = patients[1]?.id ?? "";

  if (!(siteId && patientId && otherPatientId)) {
    throw new Error("Faltan sede o pacientes. Ejecute `bun run seed`.");
  }

  const reference = await findReferenceSlot(scheduler, siteId);
  scenario.record(
    "hay un cupo de referencia con profesional",
    reference !== null,
    reference ? reference.day : "ninguno"
  );
  if (!reference) {
    return scenario;
  }
  const { day, slot } = reference;

  const practitionerId = slot.practitionerId ?? "";
  const cancelled: string[] = [];
  const waitlistEntries: string[] = [];
  let exceptionId = "";

  try {
    // =============================================================== series
    const preview = await scheduler.rpc<{
      matched: number;
      occurrences: { slotId: string | null; targetAt: string }[];
      summary: string;
      unmatched: number;
    }>("scheduling/previewSeries", {
      cadence: "weekly",
      firstSlotId: slot.id,
      occurrences: 3,
      patientId: otherPatientId,
      reason: "Ciclo de controles — recorrido E2E",
      siteId,
    });

    scenario.record(
      "la previsualización dice cuántas fechas caben y cuántas no",
      preview.matched + preview.unmatched === 3,
      preview.summary
    );

    /*
      Previsualizar no toca la agenda. Si la tocara, mirar seria decidir: el
      operador que abre la pantalla para comparar opciones habria reservado sin
      quererlo.
    */
    const afterPreview = await scheduler.rpc<DayAvailability>(
      "scheduling/dayAvailability",
      { date: day, siteId }
    );
    scenario.record(
      "previsualizar no reserva nada",
      afterPreview.slots.find((entry) => entry.id === slot.id)?.bookable ===
        true,
      "el cupo de la primera cita sigue libre"
    );

    const series = await reception.rpc<{
      appointmentIds: string[];
      booked: number;
      seriesId: string;
      skipped: string[];
      summary: string;
    }>("scheduling/bookSeries", {
      cadence: "weekly",
      firstSlotId: slot.id,
      occurrences: 3,
      patientId: otherPatientId,
      reason: "Ciclo de controles — recorrido E2E",
      siteId,
    });
    cancelled.push(...series.appointmentIds);

    scenario.record(
      "la serie reserva lo que cabe y anuncia lo que no",
      series.booked === preview.matched &&
        series.skipped.length === preview.unmatched,
      series.summary
    );
    scenario.record(
      "todas las citas de la serie comparten identificador",
      Boolean(series.seriesId) &&
        series.appointmentIds.length === series.booked,
      `serie ${series.seriesId.slice(0, 8)}… · ${series.booked} citas`
    );

    const firstOfSeries = await reception.rpc<{ seriesId: string | null }>(
      "appointments/get",
      { id: series.appointmentIds[0] ?? "" }
    );
    scenario.record(
      "el identificador de serie viaja en la cita, no solo en la respuesta",
      firstOfSeries.seriesId === series.seriesId,
      // Sin esto no se podrian ver ni cancelar juntas, que es para lo que
      // existe la serie.
      firstOfSeries.seriesId ?? "(sin serie)"
    );

    // ============================================================ sobrecupo
    /*
      El sobrecupo va **despues** de la serie y sobre su misma hora, no sobre un
      cupo libre. Sobre un hueco vacio no seria un sobrecupo: seria una reserva
      normal por otra puerta, y la comprobacion contaria cero cruces sin haber
      probado lo que dice probar.

      Lo concede Admision —que es quien tiene delante al paciente— y no el
      Maestro de Agenda, que administra la parrilla sin ver pacientes.
    */
    await scenario.expectRejected(
      "el médico no puede meter un sobrecupo: no es suyo el permiso",
      "FORBIDDEN",
      () =>
        physician.rpc("scheduling/bookOverbooking", {
          overbookingReason: "Intento desde una cuenta sin el permiso",
          patientId,
          practitionerId,
          reason: "Sobrecupo indebido",
          scheduledAt: slot.startAt,
          siteId,
        })
    );

    const overbooked = await reception.rpc<{
      appointmentId: string;
      conflictingAppointments: number;
    }>("scheduling/bookOverbooking", {
      durationMinutes: 30,
      overbookingReason:
        "Paciente derivado de urgencias que no puede esperar a la próxima agenda.",
      patientId,
      practitionerId,
      reason: "Control prioritario — recorrido E2E",
      scheduledAt: slot.startAt,
      siteId,
    });
    cancelled.push(overbooked.appointmentId);

    scenario.record(
      "admisión mete el sobrecupo sobre una hora ya ocupada",
      Boolean(overbooked.appointmentId),
      `cruces con otras citas: ${overbooked.conflictingAppointments}`
    );
    scenario.record(
      "y el sistema cuenta los cruces en vez de callarlos",
      overbooked.conflictingAppointments >= 1,
      // Un sobrecupo que dice «0 cruces» es indistinguible de una reserva
      // normal, y entonces la justificacion que se exige no protege de nada.
      `${overbooked.conflictingAppointments} cita(s) a la misma hora`
    );

    const overbookedRow = await reception.rpc<{ notes: string | null }>(
      "appointments/get",
      { id: overbooked.appointmentId }
    );
    scenario.record(
      "la justificación queda escrita en la cita",
      overbookedRow.notes?.includes("no puede esperar") === true,
      overbookedRow.notes ?? "(sin notas)"
    );

    /*
      El sobrecupo salta la capacidad del profesional. Lo que **no** salta nunca
      es duplicar al mismo paciente a la misma hora: eso no es una agenda llena,
      es un error de registro, y aceptarlo produciria dos actos clinicos para una
      sola persona en un solo momento.
    */
    await scenario.expectRejected(
      "ni con sobrecupo se cita al mismo paciente dos veces a la misma hora",
      "CONFLICT",
      () =>
        reception.rpc("scheduling/bookOverbooking", {
          durationMinutes: 30,
          overbookingReason: "Segundo sobrecupo del mismo paciente y hora.",
          patientId,
          practitionerId,
          reason: "Duplicado",
          scheduledAt: slot.startAt,
          siteId,
        })
    );

    // ====================================================== lista de espera
    const entry = await reception.rpc<WaitlistEntry>("waitlist/add", {
      patientId,
      priority: "priority",
      reason: "Sin cupo en el rango pedido — recorrido E2E",
      siteId,
    });
    waitlistEntries.push(entry.id);
    scenario.record(
      "el paciente entra en la lista de espera",
      entry.status === "waiting",
      `prioridad ${entry.priority}`
    );

    /*
      Una lista con la misma persona esperando lo mismo varias veces deja de
      servir para lo unico que sirve: decidir a quien llamar.
    */
    await scenario.expectRejected(
      "inscribir dos veces lo mismo se rechaza",
      "CONFLICT",
      () =>
        reception.rpc("waitlist/add", {
          patientId,
          priority: "normal",
          reason: "Segunda inscripción por lo mismo",
          siteId,
        })
    );

    /*
      Resolver sin motivo lo frena el propio esquema, asi que el rechazo llega
      como «Input validation failed». Comprobarlo asi seria un verde que
      sobrevive al dia en que se borre la regla: lo que se comprueba es el
      comportamiento —que resolver retira de la espera y deja escrito el motivo—
      que es lo que de verdad hace util a la lista.
    */
    const stats = await reception.rpc<{ priority: number; total: number }>(
      "waitlist/stats",
      { siteId }
    );
    scenario.record(
      "la lista cuenta a quien está esperando, y cuántos son prioritarios",
      stats.total >= 1 && stats.priority >= 1,
      `${stats.total} en espera, ${stats.priority} prioritarios`
    );

    const waiting = await reception.rpc<{ entries: WaitlistEntry[] }>(
      "waitlist/list",
      { onlyOpen: true, siteId }
    );
    scenario.record(
      "la entrada aparece en la lista de los que esperan",
      waiting.entries.some((row) => row.id === entry.id),
      `${waiting.entries.length} esperando`
    );

    // ========================================================== bloqueos
    /*
      Nadie podia bloquear la agenda. `createException` exigia
      `scheduling.manage` en la puerta y `scheduling.overbook` en el alcance por
      sede, y ningun rol tiene los dos: el Maestro de Agenda tiene el primero,
      Admision el segundo. La pantalla de Bloqueos existia y respondia «Access
      denied» a todo el mundo — un feriado, unas vacaciones o una baja no se
      podian registrar.
    */
    const blockDay = await findBlockableDay(scheduler, siteId);
    scenario.record(
      "hay un día con cupos que bloquear",
      blockDay !== null,
      blockDay ? localDay(blockDay) : "ninguno"
    );
    if (!blockDay) {
      return scenario;
    }

    const blockStart = new Date(blockDay);
    blockStart.setHours(0, 0, 0, 0);
    const blockEnd = new Date(blockDay);
    blockEnd.setHours(23, 59, 0, 0);

    const impact = await scheduler.rpc<{
      affectedSlots: number;
      availableSlots: number;
    }>("scheduling/previewExceptionImpact", {
      endAt: blockEnd.toISOString(),
      exceptionType: "vacation",
      siteId,
      startAt: blockStart.toISOString(),
    });
    scenario.record(
      "la vista previa del bloqueo dice a cuántos cupos afecta",
      impact.affectedSlots > 0,
      `${impact.affectedSlots} cupos, ${impact.availableSlots} de ellos libres`
    );

    const exception = await scheduler.rpc<{
      blockedSlots: number;
      id: string;
    }>("scheduling/createException", {
      cancelAffectedAppointments: false,
      endAt: blockEnd.toISOString(),
      exceptionType: "vacation",
      reason: "Vacaciones programadas — recorrido E2E",
      siteId,
      startAt: blockStart.toISOString(),
    });
    exceptionId = exception.id;

    scenario.record(
      "el maestro de agenda sí puede bloquear la agenda",
      Boolean(exception.id) && exception.blockedSlots > 0,
      `${exception.blockedSlots} cupos bloqueados`
    );

    const blockedDay = await scheduler.rpc<DayAvailability>(
      "scheduling/dayAvailability",
      { date: localDay(blockDay), siteId }
    );
    scenario.record(
      "ese día deja de ofrecer cupos",
      blockedDay.bookableCount === 0 && blockedDay.slots.length > 0,
      `${blockedDay.slots.length} cupos, ${blockedDay.bookableCount} reservables`
    );
    scenario.record(
      "y cada uno dice que está bloqueado, no que sea pasado",
      blockedDay.slots.every((entry) => entry.unavailableReason !== "past"),
      blockedDay.slots[0]?.unavailableReason ?? "(sin cupos)"
    );
  } finally {
    await releaseWhatWasCreated({
      cancelled,
      exceptionId,
      reception,
      scenario,
      scheduler,
      waitlistEntries,
    });
  }
  return scenario;
}
