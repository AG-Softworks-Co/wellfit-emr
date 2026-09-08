import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de R—01: una cita no contiene datos clínicos.
 *
 * Es la única invariante **parcial** del modelo, y el recorrido lo trata como
 * tal: comprueba que la frontera se **mide**, no que se impida. El aviso no
 * bloquea a propósito — filtrar texto libre por heurística acabaría rechazando
 * notas administrativas legítimas, y la reacción de quien las escribe sería
 * redactarlas peor, no mejor.
 *
 * Por eso la mitad de las comprobaciones son de lo contrario: que una nota
 * administrativa corriente **no** salte. Un detector que marca de más se aprende
 * a ignorar igual que uno que no marca nada, y entonces la medición deja de
 * medir.
 */

interface BoundaryResult {
  signals: { belongsTo: string; code: string; match: string }[];
  warning: string | null;
}

interface AppointmentRow {
  id: string;
  notes: string | null;
  patientId: string;
}

/** Notas administrativas legítimas: ninguna debe saltar. */
const ADMINISTRATIVE_NOTES = [
  "Paciente solicita cita en la tarde, trabaja por las mañanas.",
  "Viene acompañado por su hija. Confirmar por teléfono el día antes.",
  "Trae orden de la EPS. Verificar vigencia de la cobertura en admisión.",
  "Reprogramada a petición del paciente por viaje. Sala 3 si es posible.",
];

/** Notas con dato clínico dentro: cada una debe saltar, y decir dónde va. */
const CLINICAL_NOTES: { expect: string; text: string }[] = [
  {
    expect: "DIAGNOSIS_CODE",
    text: "Control de I10 diagnosticada el mes pasado.",
  },
  { expect: "VITAL_SIGNS", text: "Llega con TA 150/95 y FC 102." },
  {
    expect: "MEDICATION_DOSE",
    text: "Sigue con enalapril 10 mg cada 12 horas.",
  },
  { expect: "LAB_RESULT", text: "Trae glucosa 180 mg/dl de ayer." },
];

export async function runAppointmentBoundaryScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "R—01 · Una cita no contiene datos clínicos"
  );
  const reception = await signIn("reception@ibt-his.local");
  const auditor = await signIn("auditor@ibt-his.local");

  // La mitad que sostiene la otra: si esto falla, el detector marca de mas y el
  // aviso se aprende a ignorar.
  const falsePositives: string[] = [];
  for (const note of ADMINISTRATIVE_NOTES) {
    const result = await reception.rpc<BoundaryResult>(
      "appointments/checkNoteBoundary",
      { notes: note }
    );
    if (result.warning !== null) {
      falsePositives.push(note);
    }
  }
  scenario.record(
    "una nota administrativa corriente no salta",
    falsePositives.length === 0,
    falsePositives.length === 0
      ? `${ADMINISTRATIVE_NOTES.length} notas revisadas, ninguna marcada`
      : `marcadas de más: ${falsePositives.join(" | ")}`
  );

  const missed: string[] = [];
  const wrongTab: string[] = [];
  for (const note of CLINICAL_NOTES) {
    const result = await reception.rpc<BoundaryResult>(
      "appointments/checkNoteBoundary",
      { notes: note.text }
    );
    const signal = result.signals.find((item) => item.code === note.expect);
    if (!signal) {
      missed.push(note.expect);
      continue;
    }
    // El aviso tiene que decir en que pestana va el dato. Sin eso solo dice
    // «esto no va aqui», que deja a quien escribe sin saber que hacer.
    if (!signal.belongsTo) {
      wrongTab.push(note.expect);
    }
  }
  scenario.record(
    "los cuatro patrones clínicos se detectan",
    missed.length === 0,
    missed.length === 0
      ? CLINICAL_NOTES.map((note) => note.expect).join(", ")
      : `no detectados: ${missed.join(", ")}`
  );
  scenario.record(
    "el aviso dice en qué pestaña va cada dato",
    wrongTab.length === 0,
    wrongTab.length === 0
      ? "cada señal trae su destino"
      : `sin destino: ${wrongTab.join(", ")}`
  );

  /*
    Especificidad por encima de cobertura, y hecho visible.

    El patron de laboratorio declara analitos concretos; «hemoglobina» a secas
    no esta en la lista y no salta. No es un fallo: es la decision de que es
    preferible no detectar una nota clinica que marcar como clinica una
    administrativa, porque un aviso falso enseña la frontera al reves y hace
    que se ignore el siguiente. Se comprueba para que, si alguien amplia la
    cobertura, sepa que esta cambiando esa decision y no un detalle.
  */
  const undeclared = await reception.rpc<BoundaryResult>(
    "appointments/checkNoteBoundary",
    { notes: "Trae hemoglobina 9.2 g/dL de ayer." }
  );
  scenario.record(
    "un analito fuera de la lista declarada no salta, a propósito",
    undeclared.warning === null,
    "especificidad por encima de cobertura: un aviso falso enseña la frontera al revés"
  );

  const emptyNote = await reception.rpc<BoundaryResult>(
    "appointments/checkNoteBoundary",
    { notes: null }
  );
  scenario.record(
    "una nota vacía no genera aviso",
    emptyNote.warning === null && emptyNote.signals.length === 0,
    "sin señales"
  );

  // Ahora la parte que la hace «parcial»: se guarda igual.
  const { patients } = await reception.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 1, offset: 0 }
  );
  const patientId = patients[0]?.id ?? "";
  const { sites } = await reception.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites[0]?.id ?? "";

  if (!(patientId && siteId)) {
    scenario.record(
      "hay paciente y sede para agendar",
      false,
      "ejecute `bun run seed`"
    );
    return scenario;
  }

  const clinicalNote = CLINICAL_NOTES[0]?.text ?? "";
  const appointment = await reception.rpc<AppointmentRow>(
    "appointments/create",
    {
      durationMinutes: 30,
      // Mañana a esta misma hora no es un cupo publicado: se declara.
      extemporaneousReason: "MOSTRADOR",
      notes: clinicalNote,
      patientId,
      reason: "Recorrido E2E — frontera de la nota administrativa",
      scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
      siteId,
    }
  );
  scenario.record(
    "la cita con nota clínica se guarda: el aviso mide, no impide",
    appointment.notes === clinicalNote,
    "decisión deliberada — bloquear haría que las notas se redactaran peor"
  );

  const audit = await auditor.rpc<{
    items: { actionCode: string; entityId: string | null }[];
  }>("auditEvents/list", { limit: 50, offset: 0 });
  const detected = audit.items.find(
    (event) =>
      event.actionCode === "scheduling.appointment.clinical_note_detected" &&
      event.entityId === appointment.id
  );
  scenario.record(
    "cruzar la frontera deja acta, que es lo que la hace medible",
    Boolean(detected),
    detected
      ? "scheduling.appointment.clinical_note_detected"
      : "no se encontró el acta de esta cita"
  );

  await reception
    .rpc("appointments/cancel", {
      cancelledReason: "Recorrido E2E: se retira la cita de prueba.",
      id: appointment.id,
    })
    .catch(() => {
      scenario.record(`no se pudo retirar la cita ${appointment.id}`, false);
    });

  /*
    La cita se cancela, no se borra: `appointments` no expone `delete`, igual
    que los actos clinicos. Una cita cancelada es un hecho —alguien la pidio y
    luego no— y borrarla dejaria la agenda contando mal. El recorrido deja una
    fila cancelada por ejecucion, y se dice.
  */
  const cancelled = await reception.rpc<{ status: string }>(
    "appointments/get",
    { id: appointment.id }
  );
  scenario.record(
    "la cita de prueba queda cancelada, no borrada",
    cancelled.status === "cancelled",
    `estado ${cancelled.status} — una cita cancelada es un hecho, no basura`
  );

  return scenario;
}
