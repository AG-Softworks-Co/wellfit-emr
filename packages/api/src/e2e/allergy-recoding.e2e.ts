import {
  findOpenEncounter,
  type Scenario,
  Scenario as ScenarioImpl,
  signIn,
} from "./client";

/**
 * Recorrido E2E de la recodificación de alergias.
 *
 * Cierra el bucle que R—08 dejó abierto a propósito. Aquella barrera hizo lo
 * honesto —decir «no comprobado» cuando la alergia no es cotejable— pero decirlo
 * no lo corrige: la alergia sigue en la cabecera del paciente con su criticidad
 * alta y sigue sin poder frenar una receta. Este recorrido comprueba que el
 * arreglo existe y que **funciona de verdad**: no que la pantalla muestre un
 * botón, sino que después de pulsarlo una prescripción que antes pasaba en
 * silencio ahora se rechaza.
 *
 * Prueba las dos salidas, porque el dato real las pedía las dos: recodificar a
 * un grupo ATC, y reclasificar como no farmacológico —la base traía «ácaros del
 * polvo» guardado con un código CIE-10, y para un ácaro **no hay grupo ATC
 * correcto**—.
 */

/**
 * Quinolonas. El grupo al que debe llegar una alergia escrita «ciprofloxacino».
 *
 * No se usan las penicilinas —que serian el ejemplo natural— porque el paciente
 * sembrado ya tiene una alergia a `J01C` codificada, y entonces la prescripcion
 * de prueba se rechazaria por **esa** alergia y no por la que este recorrido
 * acaba de crear. Habria salido verde sin probar nada de lo que dice probar.
 */
const QUINOLONE_GROUP = "J01M";
/** Ciprofloxacino: lo que se intenta prescribir para probar la barrera. */
const CIPROFLOXACIN = "J01MA02";

const NON_DRUG_SYSTEM = "NO-FARMACOLOGICO";

interface Allergy {
  codeSystem: string;
  id: string;
  substanceCode: string;
}

interface CodingReview {
  allergies: {
    codeSystem: string;
    id: string;
    state: string;
    substanceCode: string;
    suggestions: { code: string; defaultReason: string; reason: string }[];
  }[];
  summary: { checkable: number; nonDrug: number; uncoded: number };
}

interface OrderResult {
  allergyCheckDetail: string | null;
  allergyCheckStatus: string;
  id: string;
}

export async function runAllergyRecodingScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Recodificación de alergias no comprobables"
  );
  const session = await signIn("physician@ibt-his.local");

  const encounter = await findOpenEncounter(session);
  const { practitioners } = await session.rpc<{
    practitioners: { id: string }[];
  }>("facilities/listPractitioners", { limit: 1, offset: 0 });
  const prescriberId = practitioners[0]?.id ?? "";

  /** Lo que este recorrido crea, para retirarlo al terminar. */
  const createdAllergies: string[] = [];
  const createdOrders: string[] = [];

  const prescription = {
    concentration: "500 mg",
    dosageForm: "tableta",
    dose: "1",
    durationText: "7 dias",
    encounterId: encounter.id,
    frequencyText: "cada 12 horas",
    genericName: "Ciprofloxacino",
    patientId: encounter.patientId,
    prescriberId,
    quantityTotal: "14",
    routeCode: "ORAL",
    signedAt: new Date().toISOString(),
  };

  try {
    // ------------------------------------- 1. una alergia que no se comprueba
    /*
      Se registra en texto libre a proposito: es exactamente lo que hay en las
      bases reales de antes de que existiera la codificacion, y es el caso que
      este recorrido tiene que cerrar.
    */
    const freeText = await session.rpc<Allergy>(
      "clinicalRecords/createAllergy",
      {
        codeSystem: "TEXTO",
        criticality: "high",
        patientId: encounter.patientId,
        reactionText: "Anafilaxia documentada en 2019",
        recordedAt: new Date().toISOString(),
        recordedBy: prescriberId,
        status: "active",
        substanceCode: "Ciprofloxacino",
      }
    );
    createdAllergies.push(freeText.id);

    const before = await session.rpc<CodingReview>(
      "clinicalRecords/allergyCodingReview",
      { patientId: encounter.patientId }
    );
    const uncoded = before.allergies.find(
      (allergy) => allergy.id === freeText.id
    );
    scenario.record(
      "una alergia en texto libre se declara no comprobable",
      uncoded?.state === "uncoded",
      `estado: ${uncoded?.state}`
    );

    // ---------------------------------- 2. la prescripción pasa, y consta que sí
    /*
      Este es el hecho incomodo que justifica todo lo demas: con la alergia
      documentada, criticidad alta y anafilaxia, la penicilina **pasa**. No es un
      fallo de la barrera: la barrera no puede comparar texto libre con un ATC.
      Lo que hace es no mentir sobre ello.
    */
    const beforeOrder = await session.rpc<OrderResult>(
      "medicationOrders/create",
      { ...prescription, atcCode: CIPROFLOXACIN }
    );
    createdOrders.push(beforeOrder.id);
    scenario.record(
      "con la alergia sin codificar, el fármaco pasa como «no comprobado»",
      beforeOrder.allergyCheckStatus === "unverifiable",
      beforeOrder.allergyCheckDetail ?? "(sin detalle)"
    );

    // ------------------------------------------- 3. el sistema propone, no decide
    const suggestions = uncoded?.suggestions ?? [];
    scenario.record(
      "el sistema propone el grupo ATC de las quinolonas",
      suggestions.some((suggestion) => suggestion.code === QUINOLONE_GROUP),
      suggestions.map((suggestion) => suggestion.code).join(", ") || "(ninguna)"
    );
    scenario.record(
      "cada propuesta explica por qué se propone",
      suggestions.every((suggestion) => suggestion.reason.length > 0),
      suggestions[0]?.reason ?? "(sin propuestas)"
    );

    // -------------------------------- 4. recodificar exige motivo, como corregir
    await scenario.expectRejected(
      "recodificar sin motivo se rechaza igual que cualquier corrección",
      "BAD_REQUEST",
      () =>
        session.rpc("clinicalRecords/updateAllergy", {
          changeReason: "",
          codeSystem: "ATC",
          criticality: "high",
          id: freeText.id,
          reactionText: "Anafilaxia documentada en 2019",
          status: "active",
          substanceCode: QUINOLONE_GROUP,
        })
    );

    const chosen = suggestions.find(
      (suggestion) => suggestion.code === QUINOLONE_GROUP
    );
    await session.rpc("clinicalRecords/updateAllergy", {
      changeReason:
        chosen?.defaultReason ??
        "Recodificación del alérgeno a J01M para que el cotejo al prescribir pueda comprobarlo.",
      codeSystem: "ATC",
      criticality: "high",
      id: freeText.id,
      reactionText: "Anafilaxia documentada en 2019",
      status: "active",
      substanceCode: QUINOLONE_GROUP,
    });

    // ------------------------------- 5. lo que importa: ahora sí frena la receta
    await scenario.expectRejected(
      "tras recodificar, el mismo fármaco se rechaza",
      "CONFLICT",
      () =>
        session.rpc("medicationOrders/create", {
          ...prescription,
          atcCode: CIPROFLOXACIN,
        })
    );

    const after = await session.rpc<CodingReview>(
      "clinicalRecords/allergyCodingReview",
      { patientId: encounter.patientId }
    );
    scenario.record(
      "la alergia pasa a comprobable",
      after.allergies.find((allergy) => allergy.id === freeText.id)?.state ===
        "checkable",
      `pendientes: ${after.summary.uncoded}`
    );

    // ------------------------- 6. la corrección queda encadenada y con su motivo
    const history = await session.rpc<{
      chainIntact: boolean;
      revisions: { revisionNo: number }[];
    }>("clinicalRecords/recordHistory", {
      entityId: freeText.id,
      entityType: "allergy_intolerance",
    });
    scenario.record(
      "la recodificación queda como revisión, no pisa el registro",
      history.revisions.length >= 2,
      `${history.revisions.length} revisiones`
    );
    scenario.record(
      "la cadena de revisiones sigue íntegra",
      history.chainIntact,
      "hash encadenado"
    );

    // -------------------- 7. lo que no es un fármaco no se fuerza a serlo
    /*
      El caso que el dato real pedia: un acaro no tiene grupo ATC. Marcarlo como
      no farmacologico deja de contarlo como pendiente sin inventarle una
      alergia medicamentosa que nadie ha diagnosticado.
    */
    const mite = await session.rpc<Allergy>("clinicalRecords/createAllergy", {
      codeSystem: "CIE10",
      criticality: "high",
      patientId: encounter.patientId,
      reactionText: "Broncoespasmo ante exposición a ácaros del polvo",
      recordedAt: new Date().toISOString(),
      recordedBy: prescriberId,
      status: "active",
      substanceCode: "A000",
    });
    createdAllergies.push(mite.id);

    const withMite = await session.rpc<CodingReview>(
      "clinicalRecords/allergyCodingReview",
      { patientId: encounter.patientId }
    );
    const miteRow = withMite.allergies.find(
      (allergy) => allergy.id === mite.id
    );
    scenario.record(
      "un código que no se parece a nada no recibe propuestas inventadas",
      miteRow?.suggestions.length === 0,
      `${miteRow?.suggestions.length ?? 0} propuestas`
    );

    await session.rpc("clinicalRecords/updateAllergy", {
      changeReason:
        "Reclasificación del alérgeno «A000» (CIE10) como no farmacológico: no es un medicamento, así que el cotejo contra el ATC de una prescripción no le aplica.",
      codeSystem: NON_DRUG_SYSTEM,
      criticality: "high",
      id: mite.id,
      reactionText: "Broncoespasmo ante exposición a ácaros del polvo",
      status: "active",
      substanceCode: "A000",
    });

    const final = await session.rpc<CodingReview>(
      "clinicalRecords/allergyCodingReview",
      { patientId: encounter.patientId }
    );
    scenario.record(
      "un alérgeno no farmacológico deja de contarse como pendiente",
      final.allergies.find((allergy) => allergy.id === mite.id)?.state ===
        "non-drug",
      `pendientes: ${final.summary.uncoded}`
    );
  } finally {
    /*
      Se retira lo creado, en orden inverso. Las alergias van despues de las
      ordenes porque una receta autorizada contra una alergia la referencia en
      su detalle, y dejar la alergia sin su receta contaria una historia a
      medias en la siguiente ejecucion.
    */
    for (const id of createdOrders) {
      await session.rpc("medicationOrders/delete", { id }).catch(() => {
        scenario.record(`no se pudo retirar la orden ${id}`, false);
      });
    }
    /*
      Las alergias no se borran: el modelo no expone `deleteAllergy`, y hace
      bien —una alergia registrada es historia clinica (R—07)—. Se resuelven,
      que es la operacion clinica real para retirar una que ya no aplica. Una
      alergia resuelta no entra en el cotejo, asi que el recorrido sigue siendo
      repetible; lo que queda es un registro inactivo, y eso es residuo
      declarado, no residuo escondido.
    */
    for (const [index, id] of createdAllergies.entries()) {
      const isMite = index === 1;
      await session
        .rpc("clinicalRecords/updateAllergy", {
          changeReason:
            "Registro creado por el recorrido E2E de recodificación; se resuelve al terminar.",
          codeSystem: isMite ? NON_DRUG_SYSTEM : "ATC",
          criticality: "high",
          id,
          reactionText: null,
          status: "resolved",
          substanceCode: isMite ? "A000" : QUINOLONE_GROUP,
        })
        .catch(() => {
          scenario.record(`no se pudo resolver la alergia ${id}`, false);
        });
    }

    const settled = await session.rpc<CodingReview>(
      "clinicalRecords/allergyCodingReview",
      { patientId: encounter.patientId }
    );
    scenario.record(
      "el recorrido no deja alergias activas propias",
      createdAllergies.every(
        (id) =>
          settled.allergies.find((allergy) => allergy.id === id)?.state ===
          "inactive"
      ),
      "resueltas, no borradas: la historia clínica se conserva"
    );
  }

  return scenario;
}
