import {
  findOpenEncounter,
  type Scenario,
  Scenario as ScenarioImpl,
  signIn,
} from "./client";

/**
 * Recorrido E2E de la comprobación de interacciones al prescribir.
 *
 * Monta el caso sobre el paciente: se le deja activo un anticoagulante y luego
 * se intenta añadir un AINE, que es la interacción de severidad alta más
 * corriente y la que más sangrados provoca en la práctica.
 *
 * Comprueba también lo que **no** bloquea: una interacción moderada se registra
 * y deja pasar. Si bloqueara, la barrera sería un trámite diario y un trámite
 * diario se despacha sin leerlo — se perdería la atención que las altas
 * necesitan.
 */

/** Warfarina: antitrombótico, grupo B01A. */
const WARFARIN = "B01AA03";
/** Ibuprofeno: AINE, grupo M01A. Interacción alta con B01A. */
const IBUPROFEN = "M01AE01";
/** Enalapril: IECA, grupo C09A. Interacción moderada con M01A. */
const ENALAPRIL = "C09AA02";

const JUSTIFICATION =
  "Dolor no controlado con paracetamol; se ajusta la anticoagulacion y se controla INR a las 48 horas.";

interface OrderResult {
  atcCode: string | null;
  genericName: string;
  id: string;
  interactionCheckDetail: string | null;
  interactionCheckStatus: string;
  interactionOverrideReason: string | null;
}

export async function runInteractionCheckScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Comprobación de interacciones al prescribir"
  );
  const session = await signIn("physician@ibt-his.local");

  const encounter = await findOpenEncounter(session);
  const { practitioners } = await session.rpc<{
    practitioners: { id: string }[];
  }>("facilities/listPractitioners", { limit: 1, offset: 0 });
  const prescriberId = practitioners[0]?.id ?? "";

  const base = {
    concentration: "5 mg",
    dosageForm: "tableta",
    dose: "1",
    durationText: "30 dias",
    encounterId: encounter.id,
    frequencyText: "cada 24 horas",
    patientId: encounter.patientId,
    prescriberId,
    quantityTotal: "30",
    routeCode: "oral",
    signedAt: new Date().toISOString(),
  };

  /** Órdenes creadas por el recorrido, para retirarlas al terminar. */
  const created: string[] = [];

  const { items } = await session.rpc<{ items: OrderResult[] }>(
    "medicationOrders/list",
    { limit: 100, offset: 0, patientId: encounter.patientId }
  );
  const warfarinActive = items.some((item) => item.atcCode === WARFARIN);

  if (!warfarinActive) {
    /*
      El montaje lleva justificacion porque el paciente sembrado ya puede tener
      un AINE activo, y entonces la propia barrera que este recorrido va a
      probar bloquea su preparacion. Justificar aqui no debilita nada: lo que se
      comprueba son las aserciones de despues, no el andamio.
    */
    const anticoagulant = await session.rpc<OrderResult>(
      "medicationOrders/create",
      {
        ...base,
        atcCode: WARFARIN,
        genericName: "Warfarina",
        interactionOverrideReason:
          "Montaje del recorrido E2E: se necesita un anticoagulante activo para probar la barrera.",
      }
    );
    created.push(anticoagulant.id);
  }
  scenario.record(
    "el paciente tiene un anticoagulante activo",
    true,
    warfarinActive ? "reutilizado" : "prescrito"
  );

  const nsaid = {
    ...base,
    atcCode: IBUPROFEN,
    concentration: "400 mg",
    durationText: "5 dias",
    frequencyText: "cada 8 horas",
    genericName: "Ibuprofeno",
    quantityTotal: "15",
  };

  await scenario.expectRejected(
    "un AINE sobre un anticoagulante se rechaza",
    "CONFLICT",
    () => session.rpc("medicationOrders/create", nsaid)
  );

  await scenario.expectRejected(
    "una justificación de relleno no basta",
    "CONFLICT",
    () =>
      session.rpc("medicationOrders/create", {
        ...nsaid,
        interactionOverrideReason: "ok",
      })
  );

  const overridden = await session.rpc<OrderResult>("medicationOrders/create", {
    ...nsaid,
    interactionOverrideReason: JUSTIFICATION,
  });
  created.push(overridden.id);
  scenario.record(
    "con justificación clínica pasa, y la justificación queda escrita",
    overridden.interactionCheckStatus === "overridden" &&
      overridden.interactionOverrideReason === JUSTIFICATION,
    `cotejo = ${overridden.interactionCheckStatus} · ${overridden.interactionCheckDetail}`
  );

  // Un IECA con el AINE que acaba de quedar activo: moderada. Se registra y
  // deja pasar, sin pedir nada.
  const moderate = await session.rpc<OrderResult>("medicationOrders/create", {
    ...base,
    atcCode: ENALAPRIL,
    genericName: "Enalapril",
  });
  created.push(moderate.id);
  scenario.record(
    "una interacción moderada se registra pero no bloquea",
    moderate.interactionCheckStatus === "flagged" &&
      moderate.interactionOverrideReason === null,
    `cotejo = ${moderate.interactionCheckStatus} · ${moderate.interactionCheckDetail}`
  );

  // Fuera de la cobertura del catalogo la respuesta no es «no hay
  // interaccion», es «no se comprobo».
  const uncovered = await session.rpc<OrderResult>("medicationOrders/create", {
    ...base,
    atcCode: "H03AA01",
    genericName: "Levotiroxina",
  });
  created.push(uncovered.id);
  scenario.record(
    "un grupo fuera del catálogo queda «no verificable», no «sin interacción»",
    uncovered.interactionCheckStatus === "unverifiable",
    uncovered.interactionCheckDetail ?? ""
  );

  const auditor = await signIn("auditor@ibt-his.local");
  const audit = await auditor.rpc<{
    items: { actionCode: string; reasonCode: string | null }[];
  }>("auditEvents/list", { limit: 50, offset: 0 });

  const denied = audit.items.filter((event) =>
    event.actionCode.endsWith("interaction_conflict.denied")
  );
  const authorized = audit.items.find((event) =>
    event.actionCode.endsWith("interaction_conflict.overridden")
  );

  scenario.record(
    "cada intento rechazado deja acta",
    denied.length >= 2,
    `${denied.length} actas de rechazo`
  );
  scenario.record(
    "la autorización deja acta con fármaco, interacción y justificación",
    Boolean(authorized?.reasonCode?.includes(JUSTIFICATION)),
    authorized?.reasonCode ?? "sin acta"
  );

  /*
    Se retiran las ordenes que este recorrido creo.

    Sin esto no era repetible: dejaba warfarina e ibuprofeno activos, y la
    siguiente ejecucion chocaba contra su propia basura —la warfarina de la
    segunda vuelta interaccionaba con el ibuprofeno de la primera— y moria antes
    de comprobar nada. Un E2E que solo pasa la primera vez es un E2E que miente
    la segunda.
  */
  for (const id of created) {
    await session.rpc("medicationOrders/delete", { id }).catch(() => {
      scenario.record(`no se pudo retirar la orden ${id}`, false);
    });
  }

  return scenario;
}
