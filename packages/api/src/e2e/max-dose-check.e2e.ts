import {
  findOpenEncounter,
  type Scenario,
  Scenario as ScenarioImpl,
  signIn,
} from "./client";

/**
 * Recorrido E2E de la comprobación de dosis diaria máxima.
 *
 * Se monta sobre paracetamol porque es el caso real: es el fármaco con el que
 * más se sobredosifica sin querer, precisamente por ser el más inocuo de la
 * lista. Y porque su modo de fallo es el que ninguna de las otras dos barreras
 * ve —**dos recetas correctas por separado**, una de urgencias y otra de
 * planta—, que es lo que este cotejo existe para atrapar.
 *
 * Comprueba también los dos casos en que **no** afirma nada: sin posología
 * estructurada y con una sustancia fuera del catálogo. Ahí la respuesta no es
 * «está bien», es «no se comprobó», y que eso quede escrito en la orden es la
 * mitad del valor de la barrera.
 */

/** Paracetamol. Techo de adulto: 4.000 mg/día. */
const PARACETAMOL = "N02BE01";
/**
 * Levotiroxina: fuera del catálogo de dosis **y** del de interacciones.
 *
 * Se elige así a propósito. Con warfarina el recorrido medía otra cosa: saltaba
 * la barrera de interacción contra el ibuprofeno que el recorrido anterior deja
 * activo, y nunca se llegaba a comprobar la dosis.
 */
const LEVOTHYROXINE = "H03AA01";

const JUSTIFICATION =
  "Dolor postoperatorio refractario; pauta acordada con anestesiologia y control de transaminasas a las 24 horas.";

interface OrderResult {
  atcCode: string | null;
  doseAmount: number | null;
  dosesPerDay: number | null;
  genericName: string;
  id: string;
  maxDoseCheckDetail: string | null;
  maxDoseCheckStatus: string;
  maxDoseOverrideReason: string | null;
}

export async function runMaxDoseCheckScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Comprobación de dosis diaria máxima");
  const session = await signIn("physician@ibt-his.local");

  const encounter = await findOpenEncounter(session);
  const { practitioners } = await session.rpc<{
    practitioners: { id: string }[];
  }>("facilities/listPractitioners", { limit: 1, offset: 0 });
  const prescriberId = practitioners[0]?.id ?? "";

  /*
    El techo del catalogo es de adulto. Si la atencion abierta que encontro el
    arnes fuera de un menor, el cotejo devolveria «no comprobado» con razon y el
    recorrido estaria midiendo otra cosa: mas vale decirlo que dar por bueno un
    verde que no prueba nada.
  */
  const patientRecord = await session.rpc<{ birthDate: string }>(
    "patients/get",
    { id: encounter.patientId }
  );
  const ageYears = Math.floor(
    (Date.now() - new Date(patientRecord.birthDate).getTime()) /
      (365.25 * 24 * 60 * 60 * 1000)
  );
  scenario.record(
    "el paciente de la atención abierta es adulto",
    ageYears >= 18,
    `${ageYears} años — los techos del catálogo son de adulto`
  );
  if (ageYears < 18) {
    return scenario;
  }

  /** Ordenes creadas por el recorrido, para retirarlas al terminar. */
  const created: string[] = [];

  const base = {
    dosageForm: "tableta",
    durationText: "3 dias",
    encounterId: encounter.id,
    patientId: encounter.patientId,
    prescriberId,
    routeCode: "ORAL",
    signedAt: new Date().toISOString(),
  };

  // ---------------------------------------------------------------- rechazo
  await scenario.expectRejected(
    "una pauta de 5 g/día de paracetamol se rechaza",
    "CONFLICT",
    () =>
      session.rpc("medicationOrders/create", {
        ...base,
        atcCode: PARACETAMOL,
        concentration: "1 g",
        dose: "1",
        doseAmount: 1000,
        doseAmountUnit: "mg",
        dosesPerDay: 5,
        frequencyText: "cada 4 horas",
        genericName: "Paracetamol",
        quantityTotal: "15",
      })
  );

  // ------------------------------------------------- pasa con justificación
  const overridden = await session.rpc<OrderResult>("medicationOrders/create", {
    ...base,
    atcCode: PARACETAMOL,
    concentration: "1 g",
    dose: "1",
    doseAmount: 1000,
    doseAmountUnit: "mg",
    dosesPerDay: 5,
    frequencyText: "cada 4 horas",
    genericName: "Paracetamol",
    maxDoseOverrideReason: JUSTIFICATION,
    quantityTotal: "15",
  });

  created.push(overridden.id);

  scenario.record(
    "con justificación se guarda como autorizada",
    overridden.maxDoseCheckStatus === "overridden",
    `estado: ${overridden.maxDoseCheckStatus}`
  );
  scenario.record(
    "la justificación queda escrita en la orden",
    overridden.maxDoseOverrideReason === JUSTIFICATION,
    overridden.maxDoseOverrideReason ?? "(vacía)"
  );
  scenario.record(
    "el detalle nombra el total y el techo",
    Boolean(
      overridden.maxDoseCheckDetail?.includes("5000 mg") &&
        overridden.maxDoseCheckDetail?.includes("4000 mg")
    ),
    overridden.maxDoseCheckDetail ?? "(vacío)"
  );
  scenario.record(
    "la posología estructurada se persiste",
    overridden.doseAmount === 1000 && overridden.dosesPerDay === 5,
    `${overridden.doseAmount} × ${overridden.dosesPerDay}`
  );

  // ------------------------------------------------------------- la suma
  /*
    Con 5 g/dia ya activos, cualquier pauta adicional de paracetamol se pasa. Es
    el caso que ninguna receta mirada por separado detecta.
  */
  await scenario.expectRejected(
    "una segunda receta de paracetamol se suma a la activa y se rechaza",
    "CONFLICT",
    () =>
      session.rpc("medicationOrders/create", {
        ...base,
        atcCode: PARACETAMOL,
        concentration: "500 mg",
        dose: "1",
        doseAmount: 500,
        doseAmountUnit: "mg",
        dosesPerDay: 2,
        frequencyText: "cada 12 horas",
        genericName: "Paracetamol",
        quantityTotal: "6",
      })
  );

  // ------------------------------------------- lo que no se puede comprobar
  const withoutPosology = await session.rpc<OrderResult>(
    "medicationOrders/create",
    {
      ...base,
      atcCode: PARACETAMOL,
      concentration: "500 mg",
      dose: "1 tableta",
      frequencyText: "cada 8 horas",
      genericName: "Paracetamol",
      quantityTotal: "9",
    }
  );
  created.push(withoutPosology.id);
  scenario.record(
    "sin posología estructurada queda «no comprobado», no «correcto»",
    withoutPosology.maxDoseCheckStatus === "unverifiable",
    withoutPosology.maxDoseCheckDetail ?? "(sin detalle)"
  );

  const outsideCatalog = await session.rpc<OrderResult>(
    "medicationOrders/create",
    {
      ...base,
      atcCode: LEVOTHYROXINE,
      concentration: "50 mcg",
      dose: "1",
      doseAmount: 50,
      doseAmountUnit: "mcg",
      dosesPerDay: 1,
      frequencyText: "cada 24 horas",
      genericName: "Levotiroxina",
      quantityTotal: "30",
    }
  );
  created.push(outsideCatalog.id);
  scenario.record(
    "una sustancia sin techo fijo queda «no comprobada», no bloqueada",
    outsideCatalog.maxDoseCheckStatus === "unverifiable",
    outsideCatalog.maxDoseCheckDetail ?? "(sin detalle)"
  );

  // --------------------------------------------------------------- auditoría
  // La bitacora la lee quien tiene permiso de auditoria, no quien prescribe.
  // Que el medico no la alcance no es un fallo del recorrido: es la separacion
  // de funciones haciendo su trabajo.
  const auditor = await signIn("auditor@ibt-his.local");
  const audit = await auditor.rpc<{
    items: { actionCode: string; resultCode: string }[];
  }>("auditEvents/list", { limit: 50, offset: 0 });

  scenario.record(
    "el rechazo deja acta",
    audit.items.some(
      (event) =>
        event.actionCode === "medication_order.max_dose_exceeded.denied" &&
        event.resultCode === "denied"
    ),
    "medication_order.max_dose_exceeded.denied"
  );
  /*
    Se retiran las ordenes creadas. Sin esto el recorrido no es repetible: la
    receta autorizada queda activa, la siguiente ejecucion la suma y los totales
    crecen en cada pasada hasta que las comprobaciones dejan de medir lo que
    dicen medir. Un E2E que solo funciona la primera vez es un E2E que miente la
    segunda.
  */
  for (const id of created) {
    await session.rpc("medicationOrders/delete", { id }).catch(() => {
      // Si no se pudo retirar, se dice; no se calla.
      scenario.record(`no se pudo retirar la orden ${id}`, false);
    });
  }

  scenario.record(
    "la autorización deja acta",
    audit.items.some(
      (event) =>
        event.actionCode === "medication_order.max_dose_exceeded.overridden" &&
        event.resultCode === "success"
    ),
    "medication_order.max_dose_exceeded.overridden"
  );

  return scenario;
}
