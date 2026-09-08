import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de la agenda: reservar, no reservar dos veces, y cancelar.
 *
 * La agenda es el módulo con más superficie y el que más se toca a mano en
 * operación. Lo que se comprueba aquí no es que se puedan crear citas —eso ya lo
 * hace el recorrido clínico— sino las tres cosas que impiden que la agenda
 * cuente mal:
 *
 * 1. **Un cupo reservado deja de ofrecerse.** Si siguiera apareciendo libre, dos
 *    operadores citarían a dos pacientes a la misma hora con el mismo
 *    profesional, y el segundo se enteraría en la sala de espera.
 * 2. **Reservarlo otra vez se rechaza en el servidor.** La pantalla deja de
 *    ofrecerlo, pero la pantalla no es la barrera: dos pestañas abiertas, o una
 *    integración, llegan igual.
 * 3. **Cancelar devuelve el cupo.** Sin esto cada cancelación consumiría agenda
 *    real: el hueco existiría en el calendario del profesional y no se podría
 *    ofrecer a nadie.
 *
 * También el **bloqueo optimista**: actuar sobre una cita con un sello viejo se
 * rechaza. Es la garantía de verdad detrás del aviso «otro usuario modificó esta
 * cita» — el aviso solo llega si el refresco en segundo plano corrió, y con la
 * pestaña oculta no corre.
 */

interface Slot {
  bookable: boolean;
  id: string;
  practitionerId: string | null;
  requiresPractitionerSelection: boolean;
  startAt: string;
  unavailableReason: string | null;
}

interface DayAvailability {
  bookableCount: number;
  slots: Slot[];
}

interface AppointmentRow {
  id: string;
  status: string;
  updatedAt: string;
}

/** Día que se explora buscando un cupo libre. Se mira más de uno a propósito. */
const DAYS_TO_SCAN = 14;

function localDay(offsetDays: number): string {
  const day = new Date();
  day.setDate(day.getDate() + offsetDays);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

/**
 * H-A · la puerta directa ya no rodea la agenda.
 *
 * `appointments/create` insertaba una cita sin mirar disponibilidad, sin
 * comprobar cruces y sin consumir cupo. Se ejercitó con una petición real antes
 * de arreglarlo: **dos pacientes a las 09:00 con el mismo médico**, en un día
 * sin parrilla ninguna.
 *
 * La puerta no se cierra —registrar a posteriori una cita pactada por teléfono
 * es operación diaria de hospital— pero lleva guardia y motivo tipificado, como
 * el sobrecupo. Estas cuatro comprobaciones son lo único que impide que vuelva a
 * estar abierta.
 *
 * Devuelve el id de la cita que deja creada, para que quien la llame la retire.
 */
async function checkDirectBookingGuard(
  scenario: Scenario,
  params: {
    admin: Awaited<ReturnType<typeof signIn>>;
    day: string;
    patientId: string;
    practitionerId: string | null;
    reception: Awaited<ReturnType<typeof signIn>>;
    siteId: string;
  }
): Promise<string> {
  const { admin, day, patientId, reception, siteId } = params;

  const { patients } = await admin.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 2, offset: 0 }
  );
  const otherPatientId =
    patients.find((row) => row.id !== patientId)?.id ?? patientId;

  const outOfGrid = {
    durationMinutes: 30,
    practitionerId: params.practitionerId,
    reason: "Cita fuera de parrilla · recorrido E2E",
    scheduledAt: new Date(`${day}T22:17:00.000Z`).toISOString(),
    serviceUnitId: null,
    siteId,
  };

  await scenario.expectRejected(
    "citar fuera de la parrilla sin declararlo se rechaza",
    "BAD_REQUEST",
    () => reception.rpc("appointments/create", { ...outOfGrid, patientId }),
    "no está publicada en la parrilla"
  );

  await scenario.expectRejected(
    "y un motivo inventado tampoco vale",
    "BAD_REQUEST",
    () =>
      reception.rpc("appointments/create", {
        ...outOfGrid,
        extemporaneousReason: "PORQUE_SI",
        patientId,
      }),
    "no reconocido"
  );

  const created = await reception.rpc<{
    bookingOrigin: string;
    extemporaneousReason: string | null;
    id: string;
  }>("appointments/create", {
    ...outOfGrid,
    extemporaneousReason: "TELEFONO",
    patientId,
  });

  scenario.record(
    "con motivo tipificado se registra, y queda marcada como fuera de parrilla",
    created.bookingOrigin === "extemporaneous" &&
      created.extemporaneousReason === "TELEFONO",
    `origen ${created.bookingOrigin} · motivo ${created.extemporaneousReason}`
  );

  /*
    La comprobacion que sostiene el diseño entero: el motivo legitima estar
    fuera de la parrilla, **no** pisar a otro paciente. Si esto pasara, la
    puerta seguiria rodeando la agenda con un papel de permiso.
  */
  await scenario.expectRejected(
    "pero ningún motivo permite pisarle la hora a otro paciente",
    "CONFLICT",
    () =>
      reception.rpc("appointments/create", {
        ...outOfGrid,
        extemporaneousReason: "MOSTRADOR",
        patientId: otherPatientId,
      }),
    "no es un caso a justificar"
  );

  return created.id;
}

export async function runAgendaSlotsScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Agenda · cupos, doble reserva y cancelación"
  );
  /*
    Dos cuentas, y no por comodidad: el maestro de agenda administra horarios
    pero tiene `patient.search` en DENY, asi que **no puede reservar** — quien
    cita a un paciente es admision. Es separacion de funciones, no una laguna, y
    el recorrido usa cada cuenta para lo que le corresponde.
  */
  const scheduler = await signIn("scheduling@ibt-his.local");
  const reception = await signIn("reception@ibt-his.local");
  const admin = await signIn("seed@ibt-his.local");

  const { sites } = await admin.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites[0]?.id ?? "";

  const { patients } = await admin.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 1, offset: 0 }
  );
  const patientId = patients[0]?.id ?? "";

  if (!(siteId && patientId)) {
    throw new Error("Faltan sede o pacientes. Ejecute `bun run seed`.");
  }

  /*
    Se busca un cupo libre recorriendo dias, no fijando uno: el seed genera
    fechas nuevas en cada ejecucion y un dia fijo convertiria el recorrido en
    algo que solo funciona en la base de quien lo escribio.
  */
  let day = "";
  let extemporaneousId = "";
  let slot: Slot | undefined;
  let before: DayAvailability | undefined;

  for (let offset = 1; offset <= DAYS_TO_SCAN; offset += 1) {
    const candidate = localDay(offset);
    const availability = await scheduler.rpc<DayAvailability>(
      "scheduling/dayAvailability",
      { date: candidate, siteId }
    );
    const free = availability.slots.find(
      (entry) => entry.bookable && entry.practitionerId
    );
    if (free) {
      day = candidate;
      slot = free;
      before = availability;
      break;
    }
  }

  scenario.record(
    "hay un cupo libre con profesional en los próximos días",
    Boolean(slot),
    slot ? `${day} · cupo ${slot.id.slice(0, 8)}…` : "ninguno encontrado"
  );

  if (!(slot && before)) {
    return scenario;
  }

  let appointmentId = "";

  try {
    // ------------------------- 1. el maestro de agenda no puede citar pacientes
    await scenario.expectRejected(
      "el maestro de agenda no puede reservar: no alcanza al paciente",
      "FORBIDDEN",
      () =>
        scheduler.rpc("scheduling/bookSlot", {
          patientId,
          practitionerId: slot.practitionerId ?? undefined,
          reason: "Intento desde una cuenta que administra horarios",
          slotId: slot.id,
        })
    );

    // ------------------------------------------------- 2. admisión sí reserva
    const reservation = await reception.rpc<{ appointmentId: string }>(
      "scheduling/bookSlot",
      {
        patientId,
        practitionerId: slot.practitionerId ?? undefined,
        reason: "Control programado — recorrido E2E de agenda",
        slotId: slot.id,
        visitType: "follow_up",
      }
    );
    appointmentId = reservation.appointmentId;

    const booked = await reception.rpc<AppointmentRow>("appointments/get", {
      id: appointmentId,
    });
    scenario.record(
      "admisión reserva el cupo y la cita nace agendada",
      booked.status === "scheduled",
      `estado ${booked.status}`
    );

    // ------------------------------- 2. deja de ofrecerse, y dice por qué
    const afterBooking = await scheduler.rpc<DayAvailability>(
      "scheduling/dayAvailability",
      { date: day, siteId }
    );
    const takenSlot = afterBooking.slots.find((entry) => entry.id === slot.id);
    scenario.record(
      "el cupo reservado deja de ser reservable",
      takenSlot?.bookable === false,
      `motivo: ${takenSlot?.unavailableReason ?? "(sin motivo)"}`
    );
    scenario.record(
      "y el motivo es que está reservado, no que sea pasado o esté bloqueado",
      takenSlot?.unavailableReason === "booked",
      takenSlot?.unavailableReason ?? "(sin motivo)"
    );
    scenario.record(
      "el recuento de reservables baja en uno",
      afterBooking.bookableCount === before.bookableCount - 1,
      `${before.bookableCount} → ${afterBooking.bookableCount}`
    );

    // ------------------------------ 3. el servidor tampoco lo deja pasar
    /*
      La pantalla deja de ofrecerlo, pero la pantalla no es la barrera: dos
      pestañas abiertas o una integracion llegan igual, y ahi el unico que
      puede decir que no es el servidor.
    */
    await scenario.expectRejected(
      "reservar dos veces el mismo cupo se rechaza en el servidor",
      "CONFLICT",
      () =>
        reception.rpc("scheduling/bookSlot", {
          patientId,
          practitionerId: slot.practitionerId ?? undefined,
          reason: "Segundo intento sobre el mismo cupo",
          slotId: slot.id,
        })
    );

    // --------------------------------------------- 4. el bloqueo optimista
    /*
      Un sello viejo significa que quien actua no vio el ultimo cambio. El
      aviso «otro usuario modifico esta cita» solo llega si el refresco en
      segundo plano corrio, y con la pestaña oculta no corre: la garantia de
      verdad es esta.
    */
    await scenario.expectRejected(
      "cancelar con un sello obsoleto se rechaza",
      "CONFLICT",
      () =>
        reception.rpc("appointments/cancel", {
          cancelledReason: "Intento con datos viejos",
          expectedUpdatedAt: new Date(
            new Date(booked.updatedAt).getTime() - 60_000
          ).toISOString(),
          id: appointmentId,
        })
    );

    // -------------------------------- 5. cancelar devuelve el cupo a la agenda
    const cancelled = await reception.rpc<
      AppointmentRow & {
        slotRelease: { action: string; message: string };
      }
    >("appointments/cancel", {
      cancelledReason: "Recorrido E2E: se libera el cupo al terminar",
      id: appointmentId,
    });

    scenario.record(
      "la cita queda cancelada",
      cancelled.status === "cancelled",
      `estado ${cancelled.status}`
    );
    scenario.record(
      "el cupo se republica en vez de retirarse",
      cancelled.slotRelease.action === "republish",
      cancelled.slotRelease.message
    );

    const afterCancel = await scheduler.rpc<DayAvailability>(
      "scheduling/dayAvailability",
      { date: day, siteId }
    );
    const freedSlot = afterCancel.slots.find((entry) => entry.id === slot.id);
    scenario.record(
      "el cupo vuelve a ofrecerse",
      freedSlot?.bookable === true,
      "sin esto, cada cancelación consumiría agenda real"
    );
    scenario.record(
      "el recuento de reservables vuelve a su sitio",
      afterCancel.bookableCount === before.bookableCount,
      `${before.bookableCount} → ${afterCancel.bookableCount}`
    );
    extemporaneousId = await checkDirectBookingGuard(scenario, {
      admin,
      day,
      patientId,
      practitionerId: slot.practitionerId,
      reception,
      siteId,
    });
  } finally {
    /*
      La cita fuera de parrilla se cancela: es residuo del recorrido, no un
      hecho clinico. Cancelarla —en vez de borrarla— es lo que el sistema
      permite y lo que haria una persona.
    */
    if (extemporaneousId) {
      await reception
        .rpc("appointments/cancel", {
          cancelledReason: "Recorrido E2E: se retira la cita de prueba",
          id: extemporaneousId,
        })
        .catch(() => {
          scenario.record(
            "no se pudo cancelar la cita fuera de parrilla",
            false
          );
        });
    }

    /*
      La cita cancelada se queda: `appointments` no expone `delete`, y hace
      bien —una cita cancelada es un hecho, y borrarla dejaria la agenda
      contando mal—. Es residuo declarado. Lo que si vuelve a su estado es el
      cupo, que es lo que importa para que el recorrido sea repetible.
    */
    if (appointmentId) {
      const check = await reception
        .rpc<AppointmentRow>("appointments/get", { id: appointmentId })
        .catch(() => null);
      if (check && check.status !== "cancelled") {
        await reception
          .rpc("appointments/cancel", {
            cancelledReason: "Recorrido E2E interrumpido: se libera el cupo",
            id: appointmentId,
          })
          .catch(() => {
            scenario.record("no se pudo liberar el cupo reservado", false);
          });
      }
    }
  }

  return scenario;
}
