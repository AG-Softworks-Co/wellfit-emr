import {
  findOpenEncounter,
  type Scenario,
  Scenario as ScenarioImpl,
  signIn,
} from "./client";

/**
 * Recorrido E2E de la comprobación de alergia al prescribir.
 *
 * Reproduce el hallazgo de la auditoría —penicilina G a un paciente con alergia
 * a penicilinas, criticidad alta, anafilaxia— contra la API real y con sesión
 * de médico, y comprueba las tres salidas del cotejo, no solo el rechazo.
 *
 * Es idempotente: reutiliza la alergia si ya está registrada, para poder
 * ejecutarlo varias veces seguidas sin acumular duplicados.
 */

const PENICILLIN_GROUP = "J01C";
const PENICILLIN_G = "J01CE01";
/** El mismo fármaco, codificado de otra forma en el propio catálogo. */
const PENICILLIN_G_ALT = "J01CE08";
const GENTAMICIN = "J01GB03";

const JUSTIFICATION =
  "Sifilis gestacional sin alternativa terapeutica; alergia referida por familiar, sin reaccion documentada.";

interface OrderResult {
  allergyCheckDetail: string | null;
  allergyCheckStatus: string;
  allergyOverrideReason: string | null;
  id: string;
}

export async function runAllergyCheckScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Comprobación de alergia al prescribir");
  const session = await signIn("physician@ibt-his.local");

  const groups = await session.rpc<{
    groups: { code: string; label: string | null }[];
  }>("peruReference/listAllergenGroups", { limit: 5, search: "penicilina" });

  scenario.record(
    "el alérgeno se busca por fármaco y devuelve el grupo",
    groups.groups.some((group) => group.code === PENICILLIN_GROUP),
    groups.groups.map((g) => `${g.code} = ${g.label}`).join(" | ")
  );

  const encounter = await findOpenEncounter(session);
  const { practitioners } = await session.rpc<{
    practitioners: { id: string }[];
  }>("facilities/listPractitioners", { limit: 1, offset: 0 });
  const prescriberId = practitioners[0]?.id ?? "";

  const existing = await session.rpc<
    { id: string; status: string; substanceCode: string }[]
  >("clinicalRecords/listAllergies", { patientId: encounter.patientId });

  const already = existing.find(
    (allergy) =>
      allergy.substanceCode === PENICILLIN_GROUP && allergy.status === "active"
  );

  if (!already) {
    await session.rpc("clinicalRecords/createAllergy", {
      codeSystem: "ATC",
      criticality: "high",
      patientId: encounter.patientId,
      reactionText: "anafilaxia",
      recordedAt: new Date().toISOString(),
      recordedBy: prescriberId,
      status: "active",
      substanceCode: PENICILLIN_GROUP,
    });
  }
  scenario.record(
    "el paciente tiene alergia activa a penicilinas, criticidad alta",
    true,
    already ? "reutilizada" : "registrada"
  );

  const prescription = {
    concentration: "1.200.000 UI",
    dosageForm: "polvo",
    dose: "1",
    durationText: "dosis unica",
    encounterId: encounter.id,
    frequencyText: "dosis unica",
    genericName: "Penicilina G Benzatinica",
    patientId: encounter.patientId,
    prescriberId,
    quantityTotal: "1",
    routeCode: "INTRAMUSCULAR",
    signedAt: new Date().toISOString(),
  };

  // El hallazgo. Antes de esto, la siguiente llamada devolvia 200.
  await scenario.expectRejected(
    "prescribir penicilina G sin justificar se rechaza",
    "CONFLICT",
    () =>
      session.rpc("medicationOrders/create", {
        ...prescription,
        atcCode: PENICILLIN_G,
      })
  );

  // El catalogo codifica el mismo producto de las dos formas: al cuarto nivel
  // ambas caen bajo J01C, al quinto una se habria escapado.
  await scenario.expectRejected(
    "la otra codificación del mismo fármaco también se rechaza",
    "CONFLICT",
    () =>
      session.rpc("medicationOrders/create", {
        ...prescription,
        atcCode: PENICILLIN_G_ALT,
      })
  );

  await scenario.expectRejected(
    "una justificación de relleno no basta",
    "CONFLICT",
    () =>
      session.rpc("medicationOrders/create", {
        ...prescription,
        allergyOverrideReason: "ok",
        atcCode: PENICILLIN_G,
      })
  );

  /** Órdenes creadas por el recorrido, para retirarlas al terminar. */
  const created: string[] = [];

  const other = await session.rpc<OrderResult>("medicationOrders/create", {
    ...prescription,
    atcCode: GENTAMICIN,
    concentration: "40 mg",
    genericName: "Gentamicina",
  });
  created.push(other.id);
  scenario.record(
    "otro grupo terapéutico pasa y queda comprobado",
    other.allergyCheckStatus === "clear",
    `cotejo = ${other.allergyCheckStatus}`
  );

  const handwritten = await session.rpc<OrderResult>(
    "medicationOrders/create",
    {
      ...prescription,
      concentration: "500 mg",
      genericName: "Medicamento sin codificar",
    }
  );
  created.push(handwritten.id);
  scenario.record(
    "sin ATC no se afirma que se comprobó: queda «no verificable»",
    handwritten.allergyCheckStatus === "unverifiable",
    handwritten.allergyCheckDetail ?? ""
  );

  const overridden = await session.rpc<OrderResult>("medicationOrders/create", {
    ...prescription,
    allergyOverrideReason: JUSTIFICATION,
    atcCode: PENICILLIN_G,
  });
  created.push(overridden.id);
  scenario.record(
    "con justificación clínica pasa, y la justificación queda escrita",
    overridden.allergyCheckStatus === "overridden" &&
      overridden.allergyOverrideReason === JUSTIFICATION,
    `cotejo = ${overridden.allergyCheckStatus} · ${overridden.allergyCheckDetail}`
  );

  // La auditoria la lee el auditor, no quien prescribe: que el medico no pueda
  // consultarla es parte de la separacion de roles, no un fallo.
  const auditor = await signIn("auditor@ibt-his.local");
  const audit = await auditor.rpc<{
    items: { actionCode: string; reasonCode: string | null }[];
  }>("auditEvents/list", { limit: 50, offset: 0 });

  const denied = audit.items.filter((event) =>
    event.actionCode.endsWith("allergy_conflict.denied")
  );
  const authorized = audit.items.find((event) =>
    event.actionCode.endsWith("allergy_conflict.overridden")
  );

  scenario.record(
    "cada intento rechazado deja acta",
    denied.length >= 3,
    `${denied.length} actas de rechazo`
  );
  scenario.record(
    "la autorización deja acta con fármaco, alergia y justificación",
    Boolean(
      authorized?.reasonCode?.includes(JUSTIFICATION) &&
        authorized.reasonCode.includes(PENICILLIN_GROUP)
    ),
    authorized?.reasonCode ?? "sin acta"
  );

  /*
    Se retiran las ordenes que este recorrido creo. Sin esto la base acumula una
    prescripcion de penicilina autorizada por cada ejecucion, y los recorridos
    siguientes cotejan contra la basura del anterior en vez de contra un estado
    conocido.
  */
  for (const id of created) {
    await session.rpc("medicationOrders/delete", { id }).catch(() => {
      scenario.record(`no se pudo retirar la orden ${id}`, false);
    });
  }

  return scenario;
}
