import {
  findOpenEncounter,
  type Scenario,
  Scenario as ScenarioImpl,
  signIn,
} from "./client";

/**
 * Recorrido E2E de R—03 y de quién dispensa.
 *
 * **R—03: una devolución exige causa clínica tipificada.**
 *
 * La regla vive en el dato —el catálogo de causas no admite ninguna
 * administrativa— y estaba fijada por pruebas de lógica pura. Aquí se comprueba
 * lo que aquellas no pueden: que el catálogo que **sirve la API** es el mismo
 * que el que declara el YAML, y que el rechazo llega hasta quien devuelve.
 *
 * De paso fija la distinción que sostiene el KPI del proyecto: devolver no es
 * desperdiciar. Lo que vuelve a stock no cuenta como pérdida; contarlo inflaría
 * el número y ocultaría el problema real.
 *
 * **Y quién dispensa.** Hasta hoy la entrega la guardaba
 * `clinical_records.write`, que tienen médico y enfermería: el mismo que
 * recetaba podía dispensarse lo recetado, y el registro nombraba como
 * responsable a quien el cliente escribiera en el formulario. Ahora hay un
 * permiso propio —`pharmacy.dispense`—, un rol que lo tiene, y quien entrega
 * sale del vínculo usuario→profesional, no del cuerpo de la petición.
 *
 * Por eso el recorrido usa **dos sesiones**: la médica prescribe, la farmacia
 * entrega. Es el flujo real, y además es lo único que puede ejercer la
 * separación: con una sola cuenta, una barrera entre dos oficios pasa en verde
 * sin haber sido nunca atacada.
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
    "Farmacia · dispensar es un acto con responsable (R—03)"
  );
  /** Quien receta. */
  const session = await signIn("physician@ibt-his.local");
  /** Quien entrega. Otra persona, a propósito: ahí está la barrera. */
  const pharmacy = await signIn("pharmacy@ibt-his.local");

  const encounter = await findOpenEncounter(session);
  const { practitioners } = await session.rpc<{
    practitioners: { id: string }[];
  }>("facilities/listPractitioners", { limit: 1, offset: 0 });
  const practitionerId = practitioners[0]?.id ?? "";

  const { reasons } = await pharmacy.rpc<{ reasons: ReturnReason[] }>(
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
    routeCode: "ORAL",
    signedAt: new Date().toISOString(),
  });
  created.push(order.id);

  /*
    La bandeja de farmacia es la cola, no su autoria: no receta nada, asi que
    acotar por prescriptor —la regla del clinico— le dejaria la pantalla vacia.
    Se comprueba con la receta recien creada porque un recorrido que depende de
    lo que hubiera en la base no comprueba nada.

    Vive en SQL y por eso se ataca desde aqui: la version que filtra y la que
    dejo de filtrar devuelven listas igual de plausibles.
  */
  const queue = await pharmacy.rpc<{ items: { id: string }[] }>(
    "medicationOrders/list",
    { limit: 100, offset: 0 }
  );
  scenario.record(
    "sin filtrar, farmacia ve la cola: lo recetado que nadie ha despachado",
    queue.items.some((row) => row.id === order.id),
    `${queue.items.length} recetas pendientes, incluida la recién emitida`
  );

  /*
    La misma llamada, sin filtro, contesta otra cosa a quien receta: lo suyo por
    autoria. La receta que acaba de crearse va firmada por **otro** profesional
    —el primero del catalogo—, asi que no debe estar en su bandeja aunque si
    este en la cola de farmacia. Ese contraste es lo unico que distingue un
    filtro que funciona de uno que dejo de filtrar en silencio.
  */
  const doctorTray = await session.rpc<{
    items: { id: string; prescriberId: string }[];
  }>("medicationOrders/list", { limit: 100, offset: 0 });
  const prescribers = new Set(doctorTray.items.map((row) => row.prescriberId));
  scenario.record(
    "y a quien receta la misma llamada le contesta lo suyo, no la cola",
    !doctorTray.items.some((row) => row.id === order.id) &&
      prescribers.size <= 1,
    `${doctorTray.items.length} prescripciones, ${prescribers.size} prescriptor(es): la de otro colega no aparece`
  );

  /*
    La comprobacion que da sentido al rol: quien firmo la receta no la puede
    despachar. Si esto pasara a aceptacion, la separacion entre prescribir y
    entregar habria dejado de existir sin que ninguna otra cifra lo dijera.
  */
  await scenario.expectRejected(
    "la médica que prescribe no puede dispensar lo que acaba de recetar",
    "FORBIDDEN",
    () =>
      session.rpc("medicationDispenses/dispense", {
        medicationOrderId: order.id,
        quantity: 9,
        unit: "tableta",
        unitCostCents: 120,
      })
  );

  const dispense = await pharmacy.rpc<{ encounterId: string; id: string }>(
    "medicationDispenses/dispense",
    {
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
      pharmacy.rpc("medicationDispenses/returnDispense", {
        dispenseId: dispense.id,
        quantity: 1,
        reasonCode: "REAGENDAMIENTO",
      })
  );

  const returned = await pharmacy.rpc<{
    id: string;
    status: string;
    wastedCents: number;
  }>("medicationDispenses/returnDispense", {
    dispenseId: dispense.id,
    note: "Recorrido E2E: devolución con causa clínica del catálogo.",
    quantity: 3,
    reasonCode: reusable?.code ?? wasteful?.code ?? "",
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

  const wasted = await pharmacy.rpc<{ wastedCents: number }>(
    "medicationDispenses/returnDispense",
    {
      dispenseId: dispense.id,
      note: "Recorrido E2E: devolución que sí destruye producto.",
      quantity: 2,
      reasonCode: wasteful?.code ?? "",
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
      pharmacy.rpc("medicationDispenses/returnDispense", {
        dispenseId: dispense.id,
        note: "Recorrido E2E: cantidad deliberadamente superior a la dispensada.",
        quantity: 999,
        reasonCode: reusable?.code ?? wasteful?.code ?? "",
      })
  );

  // ------------------- identificación del producto entregado (C-1 y C-2)
  /*
    La prescripcion nombra un principio activo; farmacia entrega un producto
    concreto. Estas comprobaciones son sobre lo segundo, que hasta ahora no
    constaba en ninguna parte.

    Los tres peldaños de la escalera (OFF/SOFT/HARD) se ejercitan en las pruebas
    unitarias de `dispensed-product.ts`: el modo se lee del YAML al arrancar el
    modulo, asi que cambiarlo desde aqui exigiria reiniciar el servidor a mitad
    de recorrido. Lo que si se comprueba aqui es lo que **no depende del modo**,
    que es lo que de verdad hay que defender.
  */
  const policy = await pharmacy.rpc<{
    mode: string;
    modeRationale: string;
    origins: { code: string; isOfficial: boolean }[];
  }>("medicationDispenses/productPolicy", {});

  scenario.record(
    "la pantalla puede preguntar qué se le exige hoy a farmacia, y por qué",
    Boolean(policy.mode && policy.modeRationale.length > 20),
    `modo ${policy.mode} · ${policy.modeRationale.slice(0, 70)}…`
  );

  scenario.record(
    "no se ofrece marcar como oficial un origen cuyo padrón no está cargado",
    policy.origins.every((origin) => !origin.isOfficial),
    // Ofrecerlo invitaria a marcar como venido de SISMED algo tecleado a mano:
    // la peor version del problema que este campo existe para impedir.
    `${policy.origins.length} orígenes seleccionables, ninguno oficial`
  );

  const withoutCode = await pharmacy.rpc<{ id: string }>(
    "medicationDispenses/dispense",
    {
      medicationOrderId: order.id,
      productName: "Paracetamol 500 mg · recorrido E2E",
      quantity: 1,
      unit: "tableta",
      unitCostCents: 120,
    }
  );

  /*
    La comprobacion que sostiene la decision C-1. Si esto fallara, una regla de
    datos estaria deteniendo a farmacia por un hueco de catalogo que no depende
    de este equipo — el pecado exacto del sistema al que se sustituye.
  */
  scenario.record(
    "se despacha sin código SISMED: ninguna regla de datos para a farmacia",
    Boolean(withoutCode.id),
    `dispensación ${withoutCode.id} sin código, con el padrón sin cargar`
  );

  await scenario.expectRejected(
    "pero un origen del dato inventado sí se rechaza, en cualquier modo",
    "BAD_REQUEST",
    () =>
      pharmacy.rpc("medicationDispenses/dispense", {
        medicationOrderId: order.id,
        origenDato: "PADRON_QUE_ME_INVENTO",
        quantity: 1,
        unit: "tableta",
      }),
    // Sin origen conocido, una fila no se puede interpretar: un nombre tecleado
    // a mano y un codigo de padron se leerian igual.
    "Origen del dato no reconocido"
  );

  const dispensed = await pharmacy.rpc<{
    dispenses: {
      codigoSismed: string | null;
      id: string;
      origenDato: string;
    }[];
  }>("medicationDispenses/listByEncounter", { encounterId: encounter.id });

  const mine = dispensed.dispenses.find((row) => row.id === withoutCode.id);
  scenario.record(
    "y queda escrito de dónde salió la identificación, no en blanco",
    mine?.origenDato === "CAPTURA_MANUAL" && mine?.codigoSismed === null,
    `origen ${mine?.origenDato ?? "?"} · código ${mine?.codigoSismed ?? "ninguno"}`
  );

  // ------------------- lo que farmacia ve, y lo que no
  /*
    Un aviso se apaga cuando el hecho deja de ser cierto, no cuando alguien lo
    lee: despachada la receta, sale de la cola sola. Si esto fallara, la bandeja
    crecería para siempre y dejaría de servir para decidir por dónde seguir.
  */
  const queueAfter = await pharmacy.rpc<{ items: { id: string }[] }>(
    "medicationOrders/list",
    { limit: 100, offset: 0 }
  );
  scenario.record(
    "y una vez despachada, sale de la cola sin que nadie la marque",
    !queueAfter.items.some((row) => row.id === order.id),
    `${queueAfter.items.length} pendientes, ya sin la recién despachada`
  );

  /*
    Farmacia ve la receta y el paciente **para poder frenar**: una entrega a
    ciegas no se puede detener ante una alergia. Lo que no ve es la historia
    completa — entregar un frasco no la necesita.
  */
  const byEncounter = await pharmacy.rpc<{ items: unknown[] }>(
    "medicationOrders/list",
    { encounterId: encounter.id, limit: 20, offset: 0 }
  );
  scenario.record(
    "desde el episodio sí ve la receta entera, despachada o no",
    byEncounter.items.length > 0,
    `${byEncounter.items.length} prescripciones del episodio`
  );

  await scenario.expectRejected(
    "pero no la historia clínica del paciente",
    "FORBIDDEN",
    () =>
      pharmacy.rpc("clinicalDocuments/list", {
        limit: 5,
        offset: 0,
        patientId: encounter.patientId,
      })
  );

  await scenario.expectRejected(
    "ni puede prescribir lo que le toca entregar",
    "FORBIDDEN",
    () =>
      pharmacy.rpc("medicationOrders/create", {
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
        routeCode: "ORAL",
        signedAt: new Date().toISOString(),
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
