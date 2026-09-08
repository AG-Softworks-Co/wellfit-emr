import {
  findOpenEncounter,
  type Scenario,
  Scenario as ScenarioImpl,
  signIn,
} from "./client";

/**
 * Recorrido E2E del traspaso de responsabilidad entre servicios.
 *
 * El traslado mueve la cama. El traspaso mueve **la responsabilidad y lo que
 * el que recibe necesita saber**, y hasta ahora eso se perdía entre la nota de
 * urgencias y la primera evolución de planta.
 *
 * Lo que se defiende aquí no es que los endpoints respondan, sino las cuatro
 * cosas que hacen que un traspaso sirva de algo:
 *
 * - Que **no bloquee el traslado**: un paciente crítico no espera a que
 *   alguien termine de escribir.
 * - Que **no mueva ni cierre nada**: es información sobre un cambio que ya
 *   ocurrió, no una segunda forma de trasladar.
 * - Que **lo acepte otra persona**: un traspaso que se acepta a sí mismo solo
 *   registra dos pulsaciones.
 * - Que **llegue a la bandeja de quien recibe**: sin bandeja, un traspaso
 *   entregado es un texto que nadie sabe que existe.
 */

interface Session {
  rpc<T>(path: string, input?: unknown): Promise<T>;
}

interface Handoff {
  acceptedAt: string | null;
  assessment: string;
  fromPractitionerName: string | null;
  fromServiceUnitName: string | null;
  id: string;
  situation: string;
  status: string;
  toPractitionerName: string | null;
  toServiceUnitId: string;
  toServiceUnitName: string | null;
}

interface Prepared {
  currentServiceUnitId: string | null;
  currentServiceUnitName: string | null;
  encounterClass: string;
  pendingHandoffId: string | null;
  reasonForVisit: string;
}

interface StaffAlert {
  acknowledgedAt: string | null;
  effectiveSeverity: string;
  entityId: string;
  entityType: string;
  id: string;
  minutesOpen: number;
  serviceUnitId: string | null;
  title: string;
}

interface AlertList {
  alerts: StaffAlert[];
  counts: { critical: number; info: number; warning: number };
  total: number;
}

interface EncounterDetail {
  encounterClass: string;
  endedAt: string | null;
  id: string;
  serviceUnitId: string;
  status: string;
}

const CONTENT = {
  assessment:
    "Consciente y orientada. TA 128/76, FC 82. Dolor 3/10 tras analgesia.",
  background:
    "Hipertensa en tratamiento con enalapril. Alergia declarada a penicilina.",
  recommendation: "Pendiente control analítico a las seis horas.",
  situation:
    "Ingresó por dolor torácico atípico de dos horas. Estable desde entonces.",
};

/** Una unidad de destino distinta de la actual, en la misma sede. */
async function pickDestination(
  session: Session,
  siteId: string,
  currentUnitId: string | null
): Promise<{ id: string; name: string } | null> {
  const { serviceUnits } = await session.rpc<{
    serviceUnits: { id: string; name: string }[];
  }>("facilities/listServiceUnits", { limit: 50, offset: 0, siteId });

  return serviceUnits.find((unit) => unit.id !== currentUnitId) ?? null;
}

/** Un traspaso incompleto aparenta que la información viajó cuando no lo hizo. */
async function checkIncompleteIsRejected(
  scenario: Scenario,
  session: Session,
  base: Record<string, unknown>
): Promise<void> {
  await scenario.expectRejected(
    "un traspaso sin evaluación se rechaza, y dice qué falta",
    "BAD_REQUEST",
    () => session.rpc("careHandoffs/deliver", { ...base, assessment: "" }),
    "Evaluación"
  );

  await scenario.expectRejected(
    "el relleno tampoco cuenta como contenido",
    "BAD_REQUEST",
    () =>
      session.rpc("careHandoffs/deliver", {
        ...base,
        background: "Sin novedad",
      }),
    "Antecedentes"
  );

  await scenario.expectRejected(
    "del mismo servicio a sí mismo no es un traspaso",
    "BAD_REQUEST",
    () =>
      session.rpc("careHandoffs/deliver", {
        ...base,
        toServiceUnitId: base.fromServiceUnitId,
      }),
    "mismo servicio"
  );
}

export async function runCareHandoffScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Traspaso de responsabilidad ED → planta");
  const physician = await signIn("physician@ibt-his.local");
  const nurse = await signIn("nurse@ibt-his.local");
  const admin = await signIn("seed@ibt-his.local");

  const open = await findOpenEncounter(admin);
  const { sites } = await admin.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites[0]?.id ?? "";

  const prepared = await physician.rpc<Prepared>("careHandoffs/prepare", {
    encounterId: open.id,
  });

  scenario.record(
    "el borrador dice de dónde sale el paciente y por qué ingresó",
    prepared.reasonForVisit.length > 0,
    `${prepared.currentServiceUnitName ?? "sin ubicación"} · ${prepared.encounterClass} · ${prepared.reasonForVisit}`
  );

  const destination = await pickDestination(
    admin,
    siteId,
    prepared.currentServiceUnitId
  );
  if (!(destination && prepared.currentServiceUnitId)) {
    scenario.record(
      "hay un servicio de destino distinto del actual",
      false,
      "la sede no tiene dos unidades de servicio"
    );
    return scenario;
  }

  const base = {
    ...CONTENT,
    encounterId: open.id,
    fromServiceUnitId: prepared.currentServiceUnitId,
    toServiceUnitId: destination.id,
  };

  await checkIncompleteIsRejected(scenario, physician, base);

  const before = await admin.rpc<EncounterDetail>("encounters/get", {
    id: open.id,
  });

  const delivered = await physician.rpc<{ id: string }>(
    "careHandoffs/deliver",
    base
  );
  scenario.record(
    "un traspaso completo se entrega",
    delivered.id.length > 0,
    `hacia ${destination.name}`
  );

  /*
    La frontera que protege R—02: el traspaso es información sobre un cambio
    que ya ocurrió, no una segunda forma de trasladar ni de dar de alta.
  */
  const after = await admin.rpc<EncounterDetail>("encounters/get", {
    id: open.id,
  });
  scenario.record(
    "entregar un traspaso no mueve ni cierra el episodio",
    after.serviceUnitId === before.serviceUnitId &&
      after.endedAt === before.endedAt &&
      after.status === before.status,
    `${after.serviceUnitId === before.serviceUnitId ? "misma unidad" : "CAMBIÓ DE UNIDAD"} · ${after.endedAt ?? "sigue abierto"}`
  );

  await scenario.expectRejected(
    "no se entregan dos traspasos a la vez sobre el mismo episodio",
    "CONFLICT",
    () => physician.rpc("careHandoffs/deliver", base),
    "pendiente"
  );

  const inbox = await nurse.rpc<{
    handoffs: Handoff[];
    staleCount: number;
    staleMinutes: number;
  }>("careHandoffs/inbox", { serviceUnitId: destination.id, siteId });

  const mine = inbox.handoffs.find((row) => row.id === delivered.id);
  scenario.record(
    "llega a la bandeja del servicio que recibe",
    mine !== undefined,
    `${inbox.handoffs.length} pendiente(s) en ${destination.name}`
  );

  scenario.record(
    "y trae quién lo entrega y desde dónde",
    Boolean(mine?.fromPractitionerName) && Boolean(mine?.fromServiceUnitName),
    `${mine?.fromPractitionerName ?? "—"} desde ${mine?.fromServiceUnitName ?? "—"}`
  );

  scenario.record(
    "recién entregado no cuenta como vencido",
    inbox.staleCount === 0,
    `vence a los ${inbox.staleMinutes} minutos`
  );

  /*
    El aviso al que recibe.

    Sin el, el traspaso solo existia para quien abriera la bandeja a proposito
    —y quien la abre a proposito es quien ya sabia que el paciente venia, justo
    el que no necesitaba el aviso—.
  */
  const alerted = await nurse.rpc<AlertList>("staffAlerts/list", { siteId });
  const alert = alerted.alerts.find((row) => row.entityId === delivered.id);

  scenario.record(
    "entregar el traspaso avisa al servicio que recibe",
    alert !== undefined,
    alert ? `«${alert.title}»` : `${alerted.total} aviso(s), ninguno de este`
  );

  scenario.record(
    "el aviso nace informativo y apunta al traspaso",
    alert?.effectiveSeverity === "info" &&
      alert.entityType === "care_handoff" &&
      alert.serviceUnitId === destination.id,
    `${alert?.effectiveSeverity} · ${alert?.entityType}`
  );

  scenario.record(
    "y nadie lo ha tomado todavía",
    alert?.acknowledgedAt === null
  );

  if (alert) {
    await nurse.rpc("staffAlerts/acknowledge", { id: alert.id });
    const taken = await nurse.rpc<AlertList>("staffAlerts/list", { siteId });
    const mineNow = taken.alerts.find((row) => row.id === alert.id);

    /*
      Tomarlo no lo cierra: sigue abierto hasta que el hecho deje de ser
      cierto. Una bandeja que se vacia leyendo se vacia sola el primer dia y
      deja de decir nada el segundo.
    */
    scenario.record(
      "tomar el aviso no lo cierra: sigue abierto y con dueño",
      mineNow !== undefined && mineNow.acknowledgedAt !== null,
      `${mineNow ? "sigue abierto" : "DESAPARECIÓ"} · tomado`
    );
  }

  /* Aceptarse a uno mismo no traspasa nada: solo registra dos pulsaciones. */
  await scenario.expectRejected(
    "quien entrega no puede aceptar su propio traspaso",
    "BAD_REQUEST",
    () => physician.rpc("careHandoffs/accept", { id: delivered.id }),
    "su propio traspaso"
  );

  const accepted = await nurse.rpc<{ acceptedAt: string }>(
    "careHandoffs/accept",
    { id: delivered.id }
  );
  scenario.record(
    "otro profesional lo acepta y queda quién lo recibió",
    accepted.acceptedAt.length > 0
  );

  await scenario.expectRejected(
    "aceptar dos veces se rechaza",
    "BAD_REQUEST",
    () => nurse.rpc("careHandoffs/accept", { id: delivered.id }),
    "ya fue aceptado"
  );

  /*
    Un traspaso aceptado no se anula: ya cambió de manos y quien lo recibió
    actuó sobre él. Borrar ese rastro es lo contrario de un registro clínico.
  */
  await scenario.expectRejected(
    "un traspaso aceptado no se anula",
    "BAD_REQUEST",
    () =>
      physician.rpc("careHandoffs/voidHandoff", {
        id: delivered.id,
        reason: "me equivoqué",
      }),
    "no se anula"
  );

  const history = await physician.rpc<{ handoffs: Handoff[] }>(
    "careHandoffs/listForEncounter",
    { encounterId: open.id }
  );
  const recorded = history.handoffs.find((row) => row.id === delivered.id);
  scenario.record(
    "queda en el historial del episodio, con quién recibió",
    recorded?.status === "accepted" && Boolean(recorded.toPractitionerName),
    `${recorded?.status} · recibido por ${recorded?.toPractitionerName ?? "—"}`
  );

  /* El hecho dejó de ser cierto: el aviso se apaga solo, sin que nadie lo cierre. */
  const afterAccept = await nurse.rpc<AlertList>("staffAlerts/list", {
    siteId,
  });
  scenario.record(
    "aceptar el traspaso apaga su aviso",
    !afterAccept.alerts.some((row) => row.entityId === delivered.id),
    `${afterAccept.total} aviso(s) abiertos, ninguno de este traspaso`
  );

  const emptied = await nurse.rpc<{ handoffs: Handoff[] }>(
    "careHandoffs/inbox",
    { serviceUnitId: destination.id, siteId }
  );
  scenario.record(
    "y sale de la bandeja de pendientes",
    !emptied.handoffs.some((row) => row.id === delivered.id),
    `${emptied.handoffs.length} pendiente(s)`
  );

  return scenario;
}
