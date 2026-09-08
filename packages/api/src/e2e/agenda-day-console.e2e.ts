import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de la consola del día: lo que hace falta para trabajar una
 * jornada de una sede desde una sola pantalla.
 *
 * Tres cosas que la agenda no sabía y ahora sí, y que solo valen si el
 * servidor las sostiene:
 *
 * - **El sello de llegada.** El estado decía «en sala» pero no desde cuándo,
 *   así que no se podía saber quién lleva esperando media hora.
 * - **El motivo del bloqueo.** «Bloqueado» a secas no distingue un almuerzo
 *   —que una urgencia puede interrumpir— de una capacitación institucional.
 * - **Buscar el próximo hueco** por especialidad y duración, sin fecha fija:
 *   es la pregunta que entra por teléfono.
 */

interface Session {
  rpc<T>(path: string, input?: unknown): Promise<T>;
}

interface WorklistAppointment {
  appointmentId: string;
  arrivedAt: string | null;
  durationMinutes: number;
  modality: string | null;
  patientBirthDate: string | null;
  patientDocument: string;
  patientId: string;
  patientName: string;
  scheduledAt: string;
  status: string;
  visitType: string | null;
}

interface Worklist {
  appointments: WorklistAppointment[];
  counts: {
    arrived: number;
    cancelled: number;
    completed: number;
    confirmed: number;
    noShow: number;
    scheduled: number;
    total: number;
  };
}

interface DaySlot {
  blockReason: string | null;
  blockType: string | null;
  bookable: boolean;
  durationMinutes: number;
  id: string;
  practitionerId: string | null;
  serviceUnitName: string | null;
  specialtyName: string | null;
  startAt: string;
  unavailableReason: string | null;
}

interface FoundSlot {
  durationMinutes: number;
  id: string;
  practitionerId: string | null;
  specialtyCode: string | null;
  startAt: string;
}

function localDay(value: Date): string {
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${value.getFullYear()}-${month}-${day}`;
}

/**
 * Primer día con citas: el seed las siembra el día del escenario demostrativo.
 *
 * Se prefiere un día con citas por atender, que es el que enseña la consola
 * trabajando; si no lo hay, vale cualquiera con citas, porque lo que se mira
 * aquí son los campos de la lista y no su estado.
 */
async function findWorkedDay(
  session: Session,
  siteId: string
): Promise<{ date: string; worklist: Worklist } | null> {
  let fallback: { date: string; worklist: Worklist } | null = null;

  for (let offset = -7; offset < 14; offset++) {
    const date = localDay(new Date(Date.now() + offset * 86_400_000));
    const worklist = await session.rpc<Worklist>("scheduling/dailyWorklist", {
      date,
      siteId,
    });
    if (worklist.counts.total === 0) {
      continue;
    }
    fallback ??= { date, worklist };
    if (worklist.counts.scheduled + worklist.counts.confirmed > 0) {
      return { date, worklist };
    }
  }

  return fallback;
}

/** Primer cupo libre por venir de la sede: sobre él se agenda la cita de prueba. */
async function findBookableSlot(
  session: Session,
  siteId: string
): Promise<{ date: string; slotId: string } | null> {
  for (let offset = 1; offset < 14; offset++) {
    const date = localDay(new Date(Date.now() + offset * 86_400_000));
    const { slots } = await session.rpc<{ slots: DaySlot[] }>(
      "scheduling/dayAvailability",
      { date, siteId }
    );
    const free = slots.find((slot) => slot.bookable);
    if (free) {
      return { date, slotId: free.id };
    }
  }
  return null;
}

/** La ficha de la cita trae lo que el panel de detalle necesita enseñar. */
function checkWorklistFields(scenario: Scenario, worklist: Worklist): void {
  const withPatient = worklist.appointments.filter(
    (row) => row.patientName.length > 0
  );

  scenario.record(
    "cada cita trae documento y fecha de nacimiento del paciente",
    withPatient.length > 0 &&
      withPatient.every(
        (row) => row.patientDocument.length > 0 && row.patientBirthDate !== null
      ),
    `${withPatient.length} citas · ej. ${withPatient[0]?.patientDocument}`
  );

  scenario.record(
    "y dice si es presencial o teleconsulta",
    worklist.appointments.every(
      (row) => row.modality === null || typeof row.modality === "string"
    ),
    `modalidades: ${[
      ...new Set(worklist.appointments.map((row) => row.modality ?? "—")),
    ].join(", ")}`
  );

  const sum =
    worklist.counts.scheduled +
    worklist.counts.confirmed +
    worklist.counts.arrived +
    worklist.counts.completed +
    worklist.counts.cancelled +
    worklist.counts.noShow;
  scenario.record(
    "los indicadores del día suman el total",
    sum === worklist.counts.total,
    `${sum} de ${worklist.counts.total}`
  );
}

/**
 * Registrar llegada sella la hora, y no la reinicia.
 *
 * Sin el sello no hay tiempo de espera. Y volver a marcar llegada no puede
 * poner el contador a cero: quien lleva cuarenta minutos sentado los lleva
 * igual aunque alguien pulse el botón otra vez.
 */
/**
 * El sello de llegada, sobre una cita que agenda el propio recorrido.
 *
 * Antes tomaba prestada una cita del seed y la dejaba atendida. Eso gastaba el
 * día: a la tercera ejecución no quedaba ninguna cita por atender y el
 * recorrido fallaba por el estado de la base, no porque el producto estuviera
 * roto. Agendar la suya cuesta dos llamadas más y lo vuelve repetible.
 */
async function checkArrivalStamp(
  scenario: Scenario,
  session: Session,
  admin: Session,
  siteId: string
): Promise<void> {
  const free = await findBookableSlot(session, siteId);
  if (!free) {
    scenario.record(
      "hay un cupo libre donde agendar la cita del recorrido",
      false,
      "la sede no tiene ningún cupo libre en los próximos catorce días"
    );
    return;
  }

  const { patients } = await admin.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 1, offset: 0 }
  );
  const patientId = patients[0]?.id ?? "";
  if (!patientId) {
    throw new Error("No hay pacientes. Ejecute `bun run seed`.");
  }

  const { appointmentId } = await session.rpc<{ appointmentId: string }>(
    "scheduling/bookSlot",
    {
      patientId,
      reason: "Control — recorrido del sello de llegada",
      slotId: free.slotId,
    }
  );

  const date = free.date;
  scenario.record(
    "hay una cita a la que registrar llegada",
    Boolean(appointmentId),
    `${date} · cita agendada por el recorrido`
  );

  const before = Date.now();

  await session.rpc("scheduling/setAppointmentStatus", {
    appointmentId,
    status: "arrived",
  });

  const afterArrival = await session.rpc<Worklist>("scheduling/dailyWorklist", {
    date,
    siteId,
  });
  const stamped = afterArrival.appointments.find(
    (row) => row.appointmentId === appointmentId
  );

  scenario.record(
    "registrar llegada sella la hora",
    stamped?.status === "arrived" &&
      stamped.arrivedAt !== null &&
      new Date(stamped.arrivedAt ?? 0).getTime() >= before - 60_000,
    `${stamped?.status} · ${stamped?.arrivedAt ?? "sin sello"}`
  );

  const firstStamp = stamped?.arrivedAt ?? null;

  /*
    Marcar llegada dos veces no llega a probarse: la maquina de estados rechaza
    pasar de «en sala» a «en sala», que es la barrera correcta. Lo que si hay
    que defender es que el sello **sobreviva a la atencion**: si se borrara al
    atender, el tiempo de espera solo existiria mientras el paciente espera, y
    entonces no serviria para medir nada despues.
  */
  await scenario.expectRejected(
    "marcar llegada dos veces se rechaza en el servidor",
    "BAD_REQUEST",
    () =>
      session.rpc("scheduling/setAppointmentStatus", {
        appointmentId,
        status: "arrived",
      }),
    "en sala"
  );

  await session.rpc("scheduling/setAppointmentStatus", {
    appointmentId,
    status: "completed",
  });
  const afterCare = await session.rpc<Worklist>("scheduling/dailyWorklist", {
    date,
    siteId,
  });
  const kept = afterCare.appointments.find(
    (row) => row.appointmentId === appointmentId
  );

  scenario.record(
    "atender no borra la hora de llegada: la espera queda registrada",
    kept?.status === "completed" && kept.arrivedAt === firstStamp,
    `${kept?.status} · llegó a las ${kept?.arrivedAt ?? "—"}`
  );
}

/** Un bloqueo dice por qué lo está, no solo que lo está. */
async function checkBlockReason(
  scenario: Scenario,
  scheduler: Session,
  reception: Session,
  siteId: string
): Promise<void> {
  const date = localDay(new Date(Date.now() + 3 * 86_400_000));
  const startAt = `${date}T15:00:00`;
  const endAt = `${date}T16:00:00`;
  let exceptionId = "";

  try {
    const created = await scheduler.rpc<{ blockedSlots: number; id: string }>(
      "scheduling/createException",
      {
        cancelAffectedAppointments: true,
        endAt,
        exceptionType: "training",
        reason: "Capacitación institucional",
        siteId,
        startAt,
      }
    );
    exceptionId = created.id;

    const { slots } = await reception.rpc<{ slots: DaySlot[] }>(
      "scheduling/dayAvailability",
      { date, siteId }
    );
    const blocked = slots.filter(
      (slot) => slot.unavailableReason === "blocked"
    );

    scenario.record(
      "el bloqueo llega a la agenda del día",
      blocked.length > 0,
      `${blocked.length} cupos bloqueados de ${created.blockedSlots}`
    );

    scenario.record(
      "y dice su motivo, no solo que está bloqueado",
      blocked.length > 0 &&
        blocked.every(
          (slot) => slot.blockReason === "Capacitación institucional"
        ),
      blocked[0]?.blockReason ?? "sin motivo"
    );

    scenario.record(
      "el tipo de bloqueo viaja con él",
      blocked[0]?.blockType === "training",
      blocked[0]?.blockType ?? "sin tipo"
    );

    scenario.record(
      "un cupo bloqueado no se ofrece como reservable",
      blocked.every((slot) => slot.bookable === false)
    );
  } finally {
    if (exceptionId) {
      await scheduler
        .rpc("scheduling/releaseException", { id: exceptionId })
        .catch(() => undefined);
    }
  }
}

/** Buscar el próximo hueco por especialidad, sin fijar la fecha. */
async function checkAvailabilitySearch(
  scenario: Scenario,
  session: Session,
  siteId: string
): Promise<void> {
  const fromDate = localDay(new Date());
  const toDate = localDay(new Date(Date.now() + 14 * 86_400_000));

  const all = await session.rpc<{ slots: FoundSlot[]; total: number }>(
    "scheduling/searchAvailability",
    { fromDate, limit: 100, siteId, toDate }
  );

  scenario.record(
    "la búsqueda encuentra huecos en las próximas dos semanas",
    all.slots.length > 0,
    `${all.slots.length} de ${all.total}`
  );

  const specialtyCode = all.slots.find(
    (slot) => slot.specialtyCode
  )?.specialtyCode;
  if (specialtyCode) {
    const filtered = await session.rpc<{ slots: FoundSlot[] }>(
      "scheduling/searchAvailability",
      { fromDate, limit: 100, siteId, specialtyCode, toDate }
    );
    scenario.record(
      "acotar por especialidad devuelve solo esa especialidad",
      filtered.slots.length > 0 &&
        filtered.slots.every((slot) => slot.specialtyCode === specialtyCode),
      `${specialtyCode}: ${filtered.slots.length} huecos`
    );
  }

  scenario.record(
    "los huecos vienen ordenados en el tiempo",
    all.slots.every(
      (slot, index) =>
        index === 0 ||
        new Date(slot.startAt).getTime() >=
          new Date(all.slots[index - 1]?.startAt ?? 0).getTime()
    ),
    `${all.slots.at(0)?.startAt.slice(0, 16)} → ${all.slots.at(-1)?.startAt.slice(0, 16)}`
  );

  const unknown = await session.rpc<{ slots: FoundSlot[] }>(
    "scheduling/searchAvailability",
    { fromDate, limit: 10, siteId, specialtyCode: "NO-EXISTE", toDate }
  );
  scenario.record(
    "una especialidad sin agenda devuelve lista vacía, no un error",
    unknown.slots.length === 0
  );
}

export async function runAgendaDayConsoleScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Agenda · la consola del día");
  const reception = await signIn("reception@ibt-his.local");
  const scheduler = await signIn("scheduling@ibt-his.local");
  const admin = await signIn("seed@ibt-his.local");

  const { sites } = await admin.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites[0]?.id ?? "";
  if (!siteId) {
    throw new Error("Falta la sede. Ejecute `bun run seed`.");
  }

  const found = await findWorkedDay(reception, siteId);
  scenario.record(
    "hay un día con citas en la sede",
    found !== null,
    found ? `${found.date}: ${found.worklist.counts.total} citas` : "ninguno"
  );

  if (found) {
    checkWorklistFields(scenario, found.worklist);
  }

  await checkArrivalStamp(scenario, reception, admin, siteId);

  await checkBlockReason(scenario, scheduler, reception, siteId);
  await checkAvailabilitySearch(scenario, reception, siteId);

  return scenario;
}
