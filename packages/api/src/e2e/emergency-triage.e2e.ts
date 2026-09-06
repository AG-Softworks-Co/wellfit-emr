import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de urgencias: triaje, cola y comienzo de atención.
 *
 * Es el módulo con más pantalla y menos red debajo. La cola de emergencia decide
 * **a quién se ve primero**, que en un servicio de urgencias es la decisión con
 * más consecuencia por minuto de todo el sistema, y hasta ahora ninguna prueba
 * la ejercitaba de punta a punta.
 *
 * Lo que se comprueba no es que la pantalla pinte tarjetas: es el orden. Un
 * paciente de prioridad I registrado **después** que uno de prioridad III tiene
 * que salir delante, porque la cola ordena por gravedad y luego por llegada. Si
 * alguna vez ordenara solo por llegada, la pantalla seguiría pareciendo correcta
 * —tarjetas, colores, minutos— mientras manda ver primero al que puede esperar.
 *
 * Se comprueban también las dos guardas que impiden contar mal el tiempo:
 * empezar la atención de un episodio sin clasificar, y empezarla dos veces.
 * Detener un reloj que ya estaba parado falsearía el indicador de «fuera de
 * objetivo», que es el único número que dice si el servicio va bien.
 */

const CRITICAL = "I";
const MINOR = "III";

interface Created {
  id: string;
}

interface QueueEntry {
  breached: boolean;
  encounterId: string;
  overdueMinutes: number;
  priority: string;
  startedCareAt: string | null;
  targetMinutes: number | null;
}

interface Queue {
  breachedCount: number;
  entries: QueueEntry[];
  waitingCount: number;
}

export async function runEmergencyTriageScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Urgencias · triaje, cola y atención");
  const physician = await signIn("physician@ibt-his.local");
  const admin = await signIn("seed@ibt-his.local");

  const { sites } = await admin.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites[0]?.id ?? "";

  const { serviceUnits } = await admin.rpc<{ serviceUnits: { id: string }[] }>(
    "facilities/listServiceUnits",
    { limit: 1, offset: 0, siteId }
  );
  const serviceUnitId = serviceUnits[0]?.id ?? "";

  const { practitioners } = await admin.rpc<{
    practitioners: { id: string }[];
  }>("facilities/listPractitioners", { limit: 1, offset: 0 });
  const assessedBy = practitioners[0]?.id ?? "";

  const { patients } = await admin.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 2, offset: 0 }
  );

  if (!(siteId && serviceUnitId && assessedBy && patients.length >= 2)) {
    throw new Error(
      "Faltan sede, unidad, profesional o pacientes. Ejecute `bun run seed`."
    );
  }

  const createdEncounters: string[] = [];

  async function openEmergencyEncounter(
    patientId: string,
    reason: string
  ): Promise<string> {
    const encounter = await physician.rpc<Created>("encounters/create", {
      careModality: "01",
      encounterClass: "EMER",
      patientId,
      reasonForVisit: reason,
      serviceGroupCode: "02",
      serviceUnitId,
      siteId,
      startedAt: new Date().toISOString(),
    });
    createdEncounters.push(encounter.id);
    return encounter.id;
  }

  try {
    // -------------------------------- 1. sin triaje no se empieza la atención
    const unclassified = await openEmergencyEncounter(
      patients[0]?.id ?? "",
      "Dolor abdominal de 6 horas de evolución"
    );

    await scenario.expectRejected(
      "empezar la atención sin haber clasificado se rechaza",
      "CONFLICT",
      () => physician.rpc("emergency/startCare", { encounterId: unclassified })
    );

    // ----------------------------- 2. el menos grave llega primero, a propósito
    /*
      El orden de llegada es el contrario al orden de atencion. Es la unica
      forma de que la comprobacion signifique algo: si el grave llegara antes,
      una cola ordenada solo por hora de llegada tambien lo pondria delante y la
      prueba pasaria sin haber probado nada.
    */
    await physician.rpc("emergency/assessTriage", {
      assessedBy,
      encounterId: unclassified,
      priority: MINOR,
      reasonText: "Dolor abdominal sin signos de alarma",
      vitalsNote: "TA 120/80, FC 78, T 36.8",
    });
    scenario.record(
      "se clasifica al primero como urgencia menor (III)",
      true,
      "llega antes y es el menos grave"
    );

    const critical = await openEmergencyEncounter(
      patients[1]?.id ?? "",
      "Dolor torácico opresivo con sudoración"
    );
    await physician.rpc("emergency/assessTriage", {
      assessedBy,
      encounterId: critical,
      priority: CRITICAL,
      reasonText: "Sospecha de síndrome coronario agudo",
      vitalsNote: "TA 90/60, FC 118, SpO2 91%",
    });

    // ------------------------------------------------- 3. la cola por gravedad
    const queue = await physician.rpc<Queue>("emergency/queue", { siteId });
    const positions = queue.entries.map((entry) => entry.encounterId);
    const criticalAt = positions.indexOf(critical);
    const minorAt = positions.indexOf(unclassified);

    scenario.record(
      "ambos episodios están en la cola",
      criticalAt >= 0 && minorAt >= 0,
      `${queue.entries.length} en espera`
    );
    scenario.record(
      "el crítico va delante del menos grave, aunque llegó después",
      criticalAt >= 0 && minorAt >= 0 && criticalAt < minorAt,
      `posiciones: crítico ${criticalAt + 1}, menor ${minorAt + 1}`
    );

    const criticalEntry = queue.entries.find(
      (entry) => entry.encounterId === critical
    );
    scenario.record(
      "la prioridad I no lleva tiempo objetivo",
      criticalEntry?.targetMinutes === null,
      // Poner un numero ahi sugeriria que esa espera es aceptable, y no lo es:
      // la atencion es inmediata.
      "no admite espera: la atención es inmediata"
    );

    const minorEntry = queue.entries.find(
      (entry) => entry.encounterId === unclassified
    );
    scenario.record(
      "la urgencia menor sí lleva objetivo, y recién clasificada no lo incumple",
      minorEntry?.targetMinutes === 60 && minorEntry?.breached === false,
      `objetivo ${minorEntry?.targetMinutes} min, incumplido: ${minorEntry?.breached}`
    );

    // ------------------------------------- 4. empezar la atención, una sola vez
    const started = await physician.rpc<{ startedCareAt: string }>(
      "emergency/startCare",
      { encounterId: critical }
    );
    scenario.record(
      "se registra el comienzo de la atención",
      Boolean(started.startedCareAt)
    );

    await scenario.expectRejected(
      "empezar dos veces la misma atención se rechaza",
      "CONFLICT",
      () => physician.rpc("emergency/startCare", { encounterId: critical })
    );

    /*
      El tablero **no** saca de la lista a quien ya se esta atendiendo, y hace
      bien: sigue en el servicio y ocupa recurso. Lo que cambia es que deja de
      contar como espera. Confundir «sigue en urgencias» con «sigue esperando»
      es lo que hace que el indicador de fuera de objetivo mienta.
    */
    const afterCare = await physician.rpc<Queue>("emergency/queue", { siteId });
    const criticalAfter = afterCare.entries.find(
      (entry) => entry.encounterId === critical
    );
    scenario.record(
      "quien ya se atiende sigue en el tablero: ocupa recurso",
      Boolean(criticalAfter),
      "el tablero muestra el servicio, no solo la sala de espera"
    );
    scenario.record(
      "pero deja de contar como espera: el reloj se detiene",
      criticalAfter?.startedCareAt !== null &&
        afterCare.waitingCount === queue.waitingCount - 1,
      `en espera: ${queue.waitingCount} → ${afterCare.waitingCount}`
    );

    // ------------------------------------------ 5. el historial de clasificación
    const history = await physician.rpc<{
      assessments: { priority: string; priorityLabel: string }[];
    }>("emergency/history", { encounterId: critical });
    scenario.record(
      "la clasificación queda registrada con su etiqueta legible",
      history.assessments[0]?.priority === CRITICAL &&
        history.assessments[0]?.priorityLabel === "Emergencia",
      history.assessments[0]?.priorityLabel ?? "(sin historial)"
    );

    // --------------------------------------------------------- 6. la auditoría
    const auditor = await signIn("auditor@ibt-his.local");
    const audit = await auditor.rpc<{ items: { actionCode: string }[] }>(
      "auditEvents/list",
      { limit: 100, offset: 0 }
    );
    scenario.record(
      "clasificar y empezar la atención dejan acta",
      audit.items.some(
        (event) => event.actionCode === "clinical.triage.assess"
      ) &&
        audit.items.some(
          (event) => event.actionCode === "clinical.triage.start_care"
        ),
      "clinical.triage.assess · clinical.triage.start_care"
    );
  } finally {
    /*
      Se retiran los episodios creados. El borrado arrastra en cascada su
      clasificacion de triaje; sin esto cada ejecucion dejaria dos pacientes
      esperando para siempre en la cola de urgencias, y la siguiente mediria el
      orden contra una cola contaminada por la anterior.
    */
    for (const id of createdEncounters) {
      await physician.rpc("encounters/delete", { id }).catch(() => {
        scenario.record(`no se pudo retirar la atención ${id}`, false);
      });
    }
  }

  return scenario;
}
