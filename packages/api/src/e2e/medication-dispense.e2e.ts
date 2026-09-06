import {
  findOpenEncounter,
  type Scenario,
  Scenario as ScenarioImpl,
  signIn,
} from "./client";

/**
 * Recorrido E2E de R—03: una devolución exige causa clínica tipificada.
 *
 * La regla vive en el dato —el catálogo de causas no admite ninguna
 * administrativa— y estaba fijada por pruebas de lógica pura. Aquí se comprueba
 * lo que aquellas no pueden: que el catálogo que **sirve la API** es el mismo
 * que el que declara el YAML, y que el rechazo llega hasta quien devuelve.
 *
 * De paso fija la distinción que sostiene el KPI del proyecto: devolver no es
 * desperdiciar. Lo que vuelve a stock no cuenta como pérdida; contarlo inflaría
 * el número y ocultaría el problema real.
 */

/** Lo que una causa de devolución nunca debe ser: administrativa. */
const ADMINISTRATIVE_CAUSE = /reagend|cita|administrativ|cierre de episodio/i;

/** Paracetamol: N02B. Sin alergia ni interacción declaradas en el catálogo. */
const PARACETAMOL = "N02BE01";

interface ReturnReason {
  code: string;
  defaultDestination: string;
  displayName: string;
  wasteful: boolean;
}

interface OrderRow {
  id: string;
}

export async function runMedicationDispenseScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "R—03 · Una devolución exige causa clínica tipificada"
  );
  const session = await signIn("physician@ibt-his.local");

  const encounter = await findOpenEncounter(session);
  const { practitioners } = await session.rpc<{
    practitioners: { id: string }[];
  }>("facilities/listPractitioners", { limit: 1, offset: 0 });
  const practitionerId = practitioners[0]?.id ?? "";

  const { reasons } = await session.rpc<{ reasons: ReturnReason[] }>(
    "medicationDispenses/listReturnReasons"
  );

  /*
    El catalogo entero, no una muestra. Si alguien anade manana una causa
    «cierre de episodio», esta comprobacion lo dice antes de que llegue a una
    devolucion real: el esquema Zod rechaza el catalogo completo, pero solo si
    alguien lo carga, y esto lo carga.
  */
  const administrative = reasons.filter((reason) =>
    ADMINISTRATIVE_CAUSE.test(`${reason.code} ${reason.displayName}`)
  );
  scenario.record(
    "ninguna causa del catálogo es administrativa",
    administrative.length === 0,
    `${reasons.length} causas, todas clínicas`
  );

  const wasteful = reasons.find((reason) => reason.wasteful);
  const reusable = reasons.find((reason) => !reason.wasteful);
  scenario.record(
    "el catálogo separa lo que se destruye de lo que se reintegra",
    Boolean(wasteful && reusable),
    `destruye: ${wasteful?.code ?? "—"} · reintegra: ${reusable?.code ?? "—"}`
  );

  const created: string[] = [];
  const order = await session.rpc<OrderRow>("medicationOrders/create", {
    atcCode: PARACETAMOL,
    concentration: "500 mg",
    dosageForm: "tableta",
    dose: "1",
    durationText: "3 dias",
    encounterId: encounter.id,
    frequencyText: "cada 8 horas",
    genericName: "Paracetamol",
    patientId: encounter.patientId,
    prescriberId: practitionerId,
    quantityTotal: "9",
    routeCode: "oral",
    signedAt: new Date().toISOString(),
  });
  created.push(order.id);

  const dispense = await session.rpc<{ encounterId: string; id: string }>(
    "medicationDispenses/dispense",
    {
      dispensedBy: practitionerId,
      medicationOrderId: order.id,
      quantity: 9,
      unit: "tableta",
      unitCostCents: 120,
    }
  );
  scenario.record(
    "se dispensa contra la orden, y la dispensación cuelga del episodio",
    dispense.encounterId === encounter.id,
    `dispensación ${dispense.id}`
  );

  // El episodio se toma de la orden, no del input: por eso una dispensacion no
  // se puede anclar a un episodio distinto del que la prescribio.
  await scenario.expectRejected(
    "una causa administrativa inventada se rechaza",
    "BAD_REQUEST",
    () =>
      session.rpc("medicationDispenses/returnDispense", {
        dispenseId: dispense.id,
        quantity: 1,
        reasonCode: "REAGENDAMIENTO",
        returnedBy: practitionerId,
      })
  );

  const returned = await session.rpc<{
    id: string;
    status: string;
    wastedCents: number;
  }>("medicationDispenses/returnDispense", {
    dispenseId: dispense.id,
    note: "Recorrido E2E: devolución con causa clínica del catálogo.",
    quantity: 3,
    reasonCode: reusable?.code ?? wasteful?.code ?? "",
    returnedBy: practitionerId,
  });
  scenario.record(
    "una causa clínica del catálogo sí se acepta",
    Boolean(returned.id),
    `estado ${returned.status}`
  );

  // Devolver no es desperdiciar: un reintegro intacto no puede contar como
  // perdida, o el KPI de desperdicio se infla y esconde el problema real.
  if (reusable) {
    scenario.record(
      "un reintegro a stock no cuenta como desperdicio",
      returned.wastedCents === 0,
      `${returned.wastedCents} céntimos imputados`
    );
  }

  const wasted = await session.rpc<{ wastedCents: number }>(
    "medicationDispenses/returnDispense",
    {
      dispenseId: dispense.id,
      note: "Recorrido E2E: devolución que sí destruye producto.",
      quantity: 2,
      reasonCode: wasteful?.code ?? "",
      returnedBy: practitionerId,
    }
  );
  scenario.record(
    "una causa que destruye producto sí imputa desperdicio",
    wasted.wastedCents > 0,
    `${wasted.wastedCents} céntimos`
  );

  /*
    La nota va puesta a proposito. Sin ella la llamada se rechazaba por «esta
    causa exige una nota» y la comprobacion pasaba en verde sin haber llegado
    nunca a la regla que dice probar. Un rechazo por el motivo equivocado es un
    falso verde: la prueba sobrevive al dia que la regla desaparezca.
  */
  await scenario.expectRejected(
    "no se puede devolver más de lo dispensado",
    "BAD_REQUEST",
    () =>
      session.rpc("medicationDispenses/returnDispense", {
        dispenseId: dispense.id,
        note: "Recorrido E2E: cantidad deliberadamente superior a la dispensada.",
        quantity: 999,
        reasonCode: reusable?.code ?? wasteful?.code ?? "",
        returnedBy: practitionerId,
      })
  );

  /*
    Se retira lo que el recorrido creo. Sin esto la siguiente ejecucion arranca
    sobre la basura de la anterior, y un E2E que solo pasa la primera vez es un
    E2E que miente la segunda.
  */
  for (const id of created) {
    await session.rpc("medicationOrders/delete", { id }).catch(() => {
      scenario.record(`no se pudo retirar la orden ${id}`, false);
    });
  }

  return scenario;
}
