import {
  findOpenEncounter,
  type Scenario,
  Scenario as ScenarioImpl,
  signIn,
} from "./client";

/**
 * Recorrido E2E de R—04 y R—05. Van juntas porque las dos dicen lo mismo desde
 * lados distintos: **la identidad de una cosa no la define su circunstancia.**
 *
 * R—04 — hospitalizar no crea un episodio de otra naturaleza. El episodio lleva
 * `encounterClass` (nivel de atención) y `serviceUnitId` (dónde está) por
 * separado; ingresar es trasladar a una unidad de otro nivel, sobre el mismo
 * episodio. Si la admisión fuera un tipo de episodio, un paciente que sube a
 * planta tendría dos historias.
 *
 * R—05 — el profesional no es propiedad de la cita. Reagendar a un cupo de
 * servicio, cuyo `practitionerId` es nulo, no debe dejar la cita sin
 * profesional. Ese defecto existió y era silencioso: rompía la generación de
 * reportes aguas abajo, donde nadie mira hasta que hay que declarar.
 */

/** Las cuatro clases FHIR: niveles de atención, no destinos administrativos. */
const FHIR_CLASSES = ["AMB", "EMER", "IMP", "OBSENC"];

/** Lo que una clase de episodio nunca debe ser: un trámite. */
const ADMINISTRATIVE_CLASSES = ["ADMISION", "HOSPITALIZACION", "INGRESO"];

interface EncounterRow {
  encounterClass: string;
  endedAt: string | null;
  id: string;
  patientId: string;
  serviceUnitId: string;
  siteId: string;
  status: string;
}

interface Slot {
  durationMinutes: number;
  id: string;
  practitionerId: string | null;
  siteId: string;
  startAt: string;
  status: string;
}

interface AppointmentRow {
  id: string;
  practitionerId: string | null;
  scheduledAt: string;
}

export async function runAdmissionAndPractitionerScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "R—04 y R—05 · La admisión es un servicio, el profesional no es de la cita"
  );
  const physician = await signIn("physician@ibt-his.local");
  const reception = await signIn("reception@ibt-his.local");

  // ---------- R—04 ----------
  const open = await findOpenEncounter(physician);
  const encounter = await physician.rpc<EncounterRow>("encounters/get", {
    id: open.id,
  });

  scenario.record(
    "el episodio lleva nivel de atención y ubicación por separado",
    FHIR_CLASSES.includes(encounter.encounterClass) &&
      Boolean(encounter.serviceUnitId),
    `clase ${encounter.encounterClass} · unidad ${encounter.serviceUnitId}`
  );

  /*
    Una clase administrativa no es un nivel de atencion. Si `ADMISION` se
    aceptara como clase, el sistema estaria diciendo que ingresar cambia la
    naturaleza del episodio, y la historia del paciente se partiria en dos.
  */
  for (const invalid of ADMINISTRATIVE_CLASSES) {
    await scenario.expectRejected(
      `«${invalid}» no se acepta como clase de episodio`,
      "BAD_REQUEST",
      () =>
        physician.rpc("encounterLocations/transfer", {
          encounterId: open.id,
          reason:
            "Recorrido E2E: se intenta usar un trámite como nivel de atención.",
          toEncounterClass: invalid,
          toServiceUnitId: encounter.serviceUnitId,
        })
    );
  }

  const { serviceUnits } = await physician.rpc<{
    serviceUnits: { id: string; name: string; siteId: string }[];
  }>("facilities/listServiceUnits", { limit: 50, offset: 0 });
  const otherUnit = serviceUnits.find(
    (unit) =>
      unit.siteId === encounter.siteId && unit.id !== encounter.serviceUnitId
  );

  if (otherUnit) {
    await physician.rpc("encounterLocations/transfer", {
      encounterId: open.id,
      reason: "Recorrido E2E: ingreso a otro nivel de atención.",
      toEncounterClass: "IMP",
      toServiceUnitId: otherUnit.id,
    });
    const admitted = await physician.rpc<EncounterRow>("encounters/get", {
      id: open.id,
    });

    // El corazon de R—04: cambia el nivel y el sitio, **no** el episodio.
    scenario.record(
      "ingresar cambia el nivel de atención, no el episodio",
      admitted.id === encounter.id &&
        admitted.patientId === encounter.patientId &&
        admitted.encounterClass === "IMP" &&
        admitted.status !== "finished",
      `mismo episodio ${admitted.id}, clase ${encounter.encounterClass} → ${admitted.encounterClass}`
    );

    // Se devuelve a su estado, para no dejar el episodio hospitalizado.
    await physician.rpc("encounterLocations/transfer", {
      encounterId: open.id,
      reason: "Recorrido E2E: se devuelve el episodio a su nivel de origen.",
      toEncounterClass: encounter.encounterClass,
      toServiceUnitId: encounter.serviceUnitId,
    });
    const back = await physician.rpc<EncounterRow>("encounters/get", {
      id: open.id,
    });
    scenario.record(
      "volver del ingreso tampoco crea un episodio nuevo",
      back.id === encounter.id &&
        back.encounterClass === encounter.encounterClass,
      `clase restaurada: ${back.encounterClass}`
    );
  } else {
    scenario.record(
      "hay una segunda unidad para ejercer el ingreso",
      false,
      "la sede no tiene otra unidad de servicio; ejecute `bun run seed`"
    );
  }

  // ---------- R—05 ----------
  /*
    Se buscan cupos a partir de **pasado manana**, no dentro de una hora.

    La ultima comprobacion de este recorrido dice que cancelar devuelve el cupo
    a la agenda, y esa es la decision de `decideSlotRelease`: republica el cupo
    salvo que su hora este demasiado proxima, en cuyo caso lo retira a
    proposito. Cogiendo el primer cupo libre de dentro de una hora, el recorrido
    caia justo en esa excepcion —dependiendo de a que hora del dia se ejecutara—
    y afirmaba lo contrario de lo que la regla decide. No era un defecto del
    codigo: era el recorrido pidiendole al sistema que se contradijera.
  */
  const now = Date.now();
  const { slots } = await reception.rpc<{ slots: Slot[] }>(
    "scheduling/listSlots",
    {
      fromDate: new Date(now + 2 * 86_400_000).toISOString(),
      limit: 2000,
      siteId: encounter.siteId,
      status: "available",
      toDate: new Date(now + 30 * 86_400_000).toISOString(),
    }
  );

  const withPractitioner = slots.find((slot) => slot.practitionerId !== null);
  // Un cupo de servicio: sin profesional asignado. Es el que produce el defecto.
  const serviceLevel = slots.find(
    (slot) =>
      slot.practitionerId === null &&
      slot.id !== withPractitioner?.id &&
      new Date(slot.startAt).getTime() !==
        new Date(withPractitioner?.startAt ?? 0).getTime()
  );

  if (!(withPractitioner && serviceLevel)) {
    scenario.record(
      "hay un cupo con profesional y un cupo de servicio",
      false,
      `con profesional: ${withPractitioner ? "sí" : "no"} · de servicio: ${serviceLevel ? "sí" : "no"}; ejecute \`bun run seed\``
    );
    return scenario;
  }
  scenario.record(
    "hay un cupo con profesional y un cupo de servicio",
    true,
    `${withPractitioner.id} (con profesional) · ${serviceLevel.id} (de servicio)`
  );

  const booking = await reception.rpc<{
    appointmentId: string;
    slotId: string;
  }>("scheduling/bookSlot", {
    patientId: encounter.patientId,
    reason: "Recorrido E2E — el profesional no es propiedad de la cita",
    slotId: withPractitioner.id,
  });

  const booked = await reception.rpc<AppointmentRow>("appointments/get", {
    id: booking.appointmentId,
  });
  scenario.record(
    "la cita nace con el profesional del cupo",
    booked.practitionerId === withPractitioner.practitionerId,
    `profesional ${booked.practitionerId}`
  );

  /*
    El defecto que R—05 registra: al reagendar a un cupo de servicio, el
    `practitionerId` nulo del cupo se escribia en la cita y la dejaba sin
    profesional. Silencioso — la cita seguia existiendo — y rompia la generacion
    de reportes aguas abajo, donde nadie mira hasta que hay que declarar.
  */
  await reception.rpc("scheduling/rescheduleAppointment", {
    appointmentId: booking.appointmentId,
    newSlotId: serviceLevel.id,
    reason: "Recorrido E2E: reagendado a un cupo de servicio.",
  });

  const rescheduled = await reception.rpc<AppointmentRow>("appointments/get", {
    id: booking.appointmentId,
  });
  scenario.record(
    "reagendar a un cupo de servicio no deja la cita sin profesional",
    rescheduled.practitionerId !== null,
    `profesional tras reagendar: ${rescheduled.practitionerId ?? "NULO — el defecto volvió"}`
  );
  scenario.record(
    "y es el mismo profesional que tenía antes",
    rescheduled.practitionerId === booked.practitionerId,
    `${booked.practitionerId} → ${rescheduled.practitionerId}`
  );

  await reception
    .rpc("appointments/cancel", {
      cancelledReason: "Recorrido E2E: se retira la cita de prueba.",
      id: booking.appointmentId,
    })
    .catch(() => {
      scenario.record(
        `no se pudo retirar la cita ${booking.appointmentId}`,
        false
      );
    });

  /*
    El cupo tiene que volver a estar libre: si la cancelacion no lo liberara,
    cada ejecucion consumiria agenda real y la siguiente encontraria menos.

    Se pregunta por **el minuto del cupo**, no por una pagina de la agenda. Antes
    se pedian los 2.000 primeros cupos libres del mes y se buscaba el suyo
    dentro: en cuanto la siembra publico mas de 2.000, el cupo liberado quedo
    fuera de la pagina y la comprobacion empezo a fallar sin que nada estuviera
    roto. Un recorrido que depende de cuantas filas quepan en una pagina es un
    recorrido roto.
  */
  const slotStart = new Date(serviceLevel.startAt).getTime();
  const { slots: afterSlots } = await reception.rpc<{ slots: Slot[] }>(
    "scheduling/listSlots",
    {
      fromDate: new Date(slotStart - 60_000).toISOString(),
      limit: 50,
      siteId: encounter.siteId,
      status: "available",
      toDate: new Date(slotStart + 60_000).toISOString(),
    }
  );
  scenario.record(
    "cancelar devuelve el cupo a la agenda",
    afterSlots.some((slot) => slot.id === serviceLevel.id),
    `cupo ${serviceLevel.id} de las ${new Date(serviceLevel.startAt).toISOString()}`
  );

  return scenario;
}
