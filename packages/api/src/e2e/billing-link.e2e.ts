import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de R—06: la facturación se deriva del acto clínico.
 *
 * Una línea de factura que no apunta a un acto real es una afirmación sin
 * respaldo: dice que se hizo algo que la historia no registra. Y al revés, un
 * acto clínico sin línea es trabajo que la institución hizo y no cobró.
 *
 * Se ejercita con **dos sesiones distintas** —el médico lee la historia, el
 * facturador crea la línea— porque esa separación es parte de la regla: quien
 * factura no escribe historia clínica.
 *
 * **No crea actos clínicos.** Factura uno que la conciliación ya señala como no
 * facturado. Los actos no se pueden borrar —eso es R—07, y está bien que sea
 * así—, de modo que crear uno dejaría residuo en cada ejecución y el recorrido
 * dejaría de ser repetible.
 */

/** El rechazo tiene que hablar del acto, no de la forma del input. */
const ABOUT_THE_ACT = /acto/i;
const ABOUT_THE_ACT_OR_CODE = /acto|codigo|código/i;
const CPMS_DESCONOCIDO = /no existe en CPMS/;

interface EncounterRow {
  id: string;
  patientId: string;
}

interface UnbilledAct {
  code: string;
  description: string;
  id: string;
  serviceType: string;
}

interface Reconciliation {
  duplicates: { actId: string; message: string }[];
  isClean: boolean;
  summary: string;
  unbackedItems: { itemId: string; message: string; serviceCode: string }[];
  unbilledActs: UnbilledAct[];
}

/**
 * Primer episodio abierto con al menos un acto sin facturar.
 *
 * La conciliacion la lee el facturador, que es quien tiene el permiso; el
 * medico aporta el episodio. Las dos sesiones hacen falta, y esa separacion es
 * parte de la regla que el recorrido defiende.
 */
async function findEncounterWithUnbilledAct(
  physician: { rpc<T>(path: string, input?: unknown): Promise<T> },
  biller: { rpc<T>(path: string, input?: unknown): Promise<T> }
): Promise<EncounterRow | null> {
  const { patients } = await physician.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 20, offset: 0 }
  );

  for (const patient of patients) {
    const { encounters } = await physician.rpc<{
      encounters: { id: string; status: string }[];
    }>("encounters/list", { limit: 10, offset: 0, patientId: patient.id });

    for (const candidate of encounters) {
      if (candidate.status === "finished") {
        continue;
      }
      const reconciliation = await biller.rpc<Reconciliation>(
        "billingItems/reconcile",
        { encounterId: candidate.id }
      );
      if (reconciliation.unbilledActs.length > 0) {
        return await physician.rpc<EncounterRow>("encounters/get", {
          id: candidate.id,
        });
      }

      /*
        Si el episodio esta abierto pero ya no tiene actos pendientes —los
        gastaron ejecuciones anteriores—, se **crea uno**. Buscar y no
        encontrar hacia que el recorrido fallara por el estado de la base y no
        por un defecto: el mismo error que ya obligo a agendar la cita propia
        en vez de tomar prestada la del seed.
      */
      await physician.rpc("clinicalRecords/createProcedure", {
        // 99202: consulta ambulatoria para paciente nuevo, II nivel (CPMS RM 550-2023).
        procedureCode: "99202",
        description: "Acto del recorrido E2E de facturación",
        encounterId: candidate.id,
        patientId: patient.id,
        performedAt: new Date().toISOString(),
        status: "completed",
      });
      return await physician.rpc<EncounterRow>("encounters/get", {
        id: candidate.id,
      });
    }
  }

  return null;
}

export async function runBillingLinkScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "R—06 · La facturación se deriva del acto clínico"
  );
  const physician = await signIn("physician@ibt-his.local");
  const biller = await signIn("billing@ibt-his.local");

  /*
    Se busca un episodio abierto **que tenga algo sin facturar**, no el primero
    que aparezca. Tomando el primero, el recorrido dependia de que le tocara el
    episodio adecuado: el dia que el seed cambio de orden se quedo sin material
    y fallaba por suerte, no por un defecto del producto.
  */
  const encounter = await findEncounterWithUnbilledAct(physician, biller);
  if (!encounter) {
    scenario.record(
      "hay un episodio abierto con actos sin facturar",
      false,
      "ninguna atención abierta tiene actos pendientes; ejecute `bun run seed`"
    );
    return scenario;
  }

  const { items: payers } = await biller.rpc<{ items: { id: string }[] }>(
    "payers/list",
    { limit: 1, offset: 0 }
  );
  const payerId = payers[0]?.id ?? "";
  if (!payerId) {
    scenario.record(
      "hay un pagador en el catálogo",
      false,
      "sin pagadores no se puede facturar; ejecute `bun run seed`"
    );
    return scenario;
  }

  const before = await biller.rpc<Reconciliation>("billingItems/reconcile", {
    encounterId: encounter.id,
  });
  scenario.record(
    "la conciliación sabe qué actos quedaron sin facturar",
    Array.isArray(before.unbilledActs),
    `${before.unbilledActs.length} acto(s) sin línea · ${before.summary}`
  );

  const act = before.unbilledActs[0];
  if (!act) {
    scenario.record(
      "hay un acto clínico sin facturar contra el que probar",
      false,
      "la atención no tiene actos pendientes; ejecute `bun run seed`"
    );
    return scenario;
  }

  // El vinculo falso es el fallo que la regla existe para impedir: una linea
  // que dice apuntar a un acto que no esta en este episodio.
  await scenario.expectRejected(
    "una línea con vínculo falso se rechaza",
    "BAD_REQUEST",
    () =>
      biller.rpc("billingItems/create", {
        encounterId: encounter.id,
        payerId,
        quantity: 1,
        serviceCode: act.code,
        serviceId: "acto-que-no-existe",
        serviceType: act.serviceType,
        totalValue: "5000.00",
        unitValue: "5000.00",
      }),
    ABOUT_THE_ACT
  );

  // Y el simetrico: un acto real con un codigo de servicio que no es el suyo
  // tampoco cuadra. El vinculo tiene que serlo de verdad, no de forma.
  await scenario.expectRejected(
    "una línea que cita un acto real con otro código se rechaza",
    "BAD_REQUEST",
    () =>
      biller.rpc("billingItems/create", {
        encounterId: encounter.id,
        payerId,
        quantity: 1,
        serviceCode: "000000",
        serviceId: act.id,
        serviceType: act.serviceType,
        totalValue: "5000.00",
        unitValue: "5000.00",
      }),
    ABOUT_THE_ACT_OR_CODE
  );

  /*
    El código de un procedimiento facturado tiene que existir en el CPMS.

    `000000` estaba en veinte líneas de la base y no existe en el catálogo del
    MINSA: entraba como si fuera un acto facturable porque nadie lo comprobaba
    contra el padrón. La barrera se acota a los tipos que de verdad llevan
    código CPMS —`procedimiento` y `consulta`—; `medicamento` y `otro_servicio`
    quedan fuera a propósito y declarados en GAP-BILL-001, porque un fármaco no
    se codifica con el código de un acto.
  */
  await scenario.expectRejected(
    "un procedimiento facturado con un código que no existe en el CPMS se rechaza",
    "BAD_REQUEST",
    () =>
      biller.rpc("billingItems/create", {
        encounterId: encounter.id,
        payerId,
        quantity: 1,
        serviceCode: "000000",
        serviceType: "procedimiento",
        totalValue: "5000.00",
        unitValue: "5000.00",
      }),
    CPMS_DESCONOCIDO
  );

  await scenario.expectRejected(
    "tampoco vale un código con forma de CPMS que nadie publicó",
    "BAD_REQUEST",
    () =>
      biller.rpc("billingItems/create", {
        encounterId: encounter.id,
        payerId,
        quantity: 1,
        serviceCode: "99999",
        serviceType: "procedimiento",
        totalValue: "5000.00",
        unitValue: "5000.00",
      }),
    CPMS_DESCONOCIDO
  );

  const lineaCpms = await biller.rpc<{ id: string; serviceCode: string }>(
    "billingItems/create",
    {
      encounterId: encounter.id,
      description: "Recorrido E2E: procedimiento con código CPMS real.",
      payerId,
      quantity: 1,
      serviceCode: act.code,
      serviceType: "procedimiento",
      totalValue: "5000.00",
      unitValue: "5000.00",
    }
  );
  scenario.record(
    "un procedimiento con código CPMS real sí se factura",
    lineaCpms.serviceCode === act.code,
    `código ${lineaCpms.serviceCode}, del CPMS del MINSA`
  );
  await biller.rpc("billingItems/delete", { id: lineaCpms.id });

  const item = await biller.rpc<{ id: string; serviceId: string | null }>(
    "billingItems/create",
    {
      encounterId: encounter.id,
      description: "Recorrido E2E: línea respaldada por un acto real.",
      payerId,
      quantity: 1,
      serviceCode: act.code,
      serviceId: act.id,
      serviceType: act.serviceType,
      totalValue: "5000.00",
      unitValue: "5000.00",
    }
  );
  scenario.record(
    "una línea respaldada por el acto sí se acepta",
    item.serviceId === act.id,
    `línea ${item.id} → acto ${act.code}`
  );

  const after = await biller.rpc<Reconciliation>("billingItems/reconcile", {
    encounterId: encounter.id,
  });
  scenario.record(
    "el acto deja de figurar como no facturado",
    after.unbilledActs.every((pending) => pending.id !== act.id),
    `${before.unbilledActs.length} → ${after.unbilledActs.length} acto(s) sin línea`
  );
  scenario.record(
    "la línea no figura como sin respaldo",
    after.unbackedItems.every((unbacked) => unbacked.itemId !== item.id),
    `${after.unbackedItems.length} línea(s) sin acto`
  );

  // Quien factura no escribe historia clinica. Es la otra mitad de la regla, y
  // sin ella la separacion seria de pantalla, no de sistema. El input va bien
  // formado a proposito: si fuera invalido el rechazo seria por la forma y no
  // por el permiso, y la comprobacion pasaria sin probar nada.
  await scenario.expectRejected(
    "quien factura no puede registrar un acto clínico",
    "FORBIDDEN",
    () =>
      biller.rpc("clinicalRecords/createProcedure", {
        // 99202: consulta ambulatoria para paciente nuevo, II nivel (CPMS RM 550-2023).
        procedureCode: "99202",
        description: "Intento del facturador — recorrido E2E",
        encounterId: encounter.id,
        patientId: encounter.patientId,
        performedAt: new Date().toISOString(),
        status: "completed",
      })
  );

  await biller.rpc("billingItems/delete", { id: item.id }).catch(() => {
    scenario.record(`no se pudo retirar la línea ${item.id}`, false);
  });

  const restored = await biller.rpc<Reconciliation>("billingItems/reconcile", {
    encounterId: encounter.id,
  });
  scenario.record(
    "el recorrido no deja residuo: la conciliación vuelve a su estado inicial",
    restored.unbilledActs.length === before.unbilledActs.length,
    `${restored.unbilledActs.length} acto(s) sin línea, como al empezar`
  );

  return scenario;
}
