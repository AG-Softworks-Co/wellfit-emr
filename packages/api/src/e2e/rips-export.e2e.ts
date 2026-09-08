import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de la exportación RIPS.
 *
 * **Lo primero que hay que decir de este módulo es que no es peruano.** RIPS,
 * SISPRO, FEV, CUPS y el catálogo CUM son **regulación colombiana**: 34 tablas
 * de referencia, ~284.000 filas, un generador y un validador. Está en el sistema
 * y está etiquetado como extranjero a propósito, porque inventar un equivalente
 * peruano produciría ficheros que ninguna autoridad acepta — que es peor que una
 * pila claramente marcada como ajena. `GAP-REP-001` sigue abierto: nadie ha
 * dicho todavía qué obligación de reporte la sustituye en Perú.
 *
 * Así que lo que este recorrido defiende **no es conformidad**. Es que el
 * mecanismo se comporta: que la exportación no se declare válida sin haber
 * generado nada, que validar diga qué reglas miró y no solo si pasó, y que
 * exportar sea una acción privilegiada de verdad — con segundo factor y sin que
 * un rol clínico pueda hacerla.
 *
 * Esa última parte es la que importa aunque el día de mañana se tire la pila
 * entera: sea cual sea el reporte que Perú exija, quien lo genera manda datos de
 * pacientes fuera de la institución.
 */

interface Session {
  rpc<T>(path: string, input?: unknown): Promise<T>;
}

interface RipsExport {
  id: string;
  payloadJson: string | null;
  status: string;
}

export async function runRipsExportScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "RIPS · exportar es privilegiado, y la pila es colombiana"
  );

  const billing: Session = await signIn("billing@ibt-his.local");
  const physician: Session = await signIn("physician@ibt-his.local");
  const admin: Session = await signIn("seed@ibt-his.local");

  const { items: payers } = await admin.rpc<{ items: { id: string }[] }>(
    "payers/list",
    { limit: 1, offset: 0 }
  );
  const payerId = payers[0]?.id ?? "";
  if (!payerId) {
    throw new Error("No hay pagadores. Ejecute `bun run seed`.");
  }

  const periodTo = new Date();
  const periodFrom = new Date(periodTo);
  periodFrom.setMonth(periodFrom.getMonth() - 1);

  const draft = {
    generatedAt: new Date().toISOString(),
    operationType: "FEV_RIPS",
    payerId,
    periodFrom: periodFrom.toISOString(),
    periodTo: periodTo.toISOString(),
  };

  const createdExports: string[] = [];

  try {
    // ------------------------------------- 1. exportar no es un permiso clínico
    /*
      Quien genera un RIPS manda datos de pacientes fuera de la institucion. Que
      el medico no pueda hacerlo no es burocracia: es la separacion que impide
      que quien tiene acceso clinico amplio pueda ademas sacarlo.
    */
    await scenario.expectRejected(
      "un rol clínico no puede crear una exportación",
      "FORBIDDEN",
      () => physician.rpc("ripsExports/create", draft)
    );

    const created = await billing.rpc<RipsExport>("ripsExports/create", draft);
    createdExports.push(created.id);
    scenario.record(
      "facturación sí puede, y nace en borrador",
      created.status === "draft",
      `estado ${created.status}`
    );
    scenario.record(
      "una exportación recién creada no trae contenido",
      created.payloadJson === null,
      // Importa que nazca vacia: un borrador con contenido invita a darlo por
      // bueno sin haberlo generado contra el periodo.
      "sin payload hasta generarlo"
    );

    // --------------------------- 2. no se valida lo que no se ha generado
    await scenario.expectRejected(
      "validar sin haber generado se rechaza",
      "BAD_REQUEST",
      () => billing.rpc("ripsExports/validatePayload", { id: created.id }),
      "generated payload"
    );

    // ------------------------------------ 3. generar exige segundo factor
    /*
      `rips.export` esta en la lista de acciones privilegiadas: exige MFA. La
      cuenta de facturacion del seed no lo tiene activado, asi que aqui el
      rechazo **es la comprobacion** — el dia en que alguien quite esa exigencia,
      esto se pone rojo.
    */
    await scenario.expectRejected(
      "generar el contenido exige segundo factor",
      "FORBIDDEN",
      () =>
        billing.rpc("ripsExports/generatePayload", {
          id: created.id,
        })
    );

    // ------------------------------------------- 4. la pila es colombiana
    const { tables } = await billing.rpc<{
      tables: { entryCount: number; name: string; sisproUrl: string }[];
    }>("ripsReference/listTables", { limit: 100, offset: 0 });

    const cums = tables.find((row) => row.name === "CatalogoCUMs");
    scenario.record(
      "el catálogo de medicamentos es el CUM colombiano, no un padrón peruano",
      Boolean(cums && cums.entryCount > 100_000),
      // No es un hallazgo nuevo: esta declarado. Se comprueba para que nadie
      // despliegue esto creyendo que el padron ya se sustituyo — el peruano
      // (petitorio DIGEMID) no esta, y no se inventa.
      `CatalogoCUMs: ${cums?.entryCount ?? 0} entradas desde ${cums?.sisproUrl ?? "?"} · GAP-REP-001 abierto`
    );

    const cups = tables.find((row) => row.name === "CUPSRips");
    scenario.record(
      "y los procedimientos son CUPS, que también es colombiano",
      Boolean(cups && cups.entryCount > 1000),
      `CUPSRips: ${cups?.entryCount ?? 0} entradas`
    );

    // ------------------- 4b. y desde ADR-0001 el generador ya no genera
    /*
      La puerta HTTP esta cerrada dos veces: primero por el segundo factor
      (seccion 3) y detras por la retirada del generador. Se comprueba aqui
      porque es donde alguien vendria a mirar el dia que se pregunte «¿por que
      no salen los RIPS?» — y la respuesta no es un fallo, es una decision.

      El generador se alimentaba de `encounter.care_modality`, columna
      colombiana retirada al legado. Emitir el campo vacio habria producido un
      fichero que parece completo, se envia, se acepta e incumple con fecha.
    */
    let generatorRefuses = false;
    let refusalMessage = "";
    try {
      const { generateRipsPayload } = await import(
        "../services/rips-generator"
      );
      await generateRipsPayload({} as never, {
        operationType: "FEV_RIPS",
        organizationTaxId: "900123456",
        payerId: "x",
        periodFrom: new Date("2026-01-01"),
        periodTo: new Date("2026-01-31"),
      });
    } catch (caught) {
      refusalMessage = (caught as Error).message;
      generatorRefuses = refusalMessage.includes("ADR-0001");
    }

    scenario.record(
      "el generador RIPS se niega a producir fichero, y dice por qué",
      generatorRefuses,
      refusalMessage.slice(0, 120)
    );

    // ----------------------------- 5. leer el catálogo no es exportarlo
    /*
      Consultar un CIE-10 lo hace cualquiera que documente; exportar es otra
      cosa. Si leer el catalogo exigiera el permiso de exportacion, la barrera
      se volveria un estorbo diario y alguien acabaria repartiendo el permiso.
    */
    const { entries } = await physician.rpc<{ entries: unknown[] }>(
      "ripsReference/listEntries",
      { limit: 3, tableName: "CIE10" }
    );
    scenario.record(
      "un rol clínico sí puede consultar el catálogo para documentar",
      entries.length > 0,
      `${entries.length} códigos CIE-10 devueltos`
    );

    // ----------------------------------------- 6. la auditoría lo registra
    const auditor = await signIn("auditor@ibt-his.local");
    const audit = await auditor.rpc<{
      items: { actionCode: string; resultCode: string }[];
    }>("auditEvents/list", { limit: 100, offset: 0 });

    scenario.record(
      "crear una exportación deja acta",
      audit.items.some((event) => event.actionCode.includes("rips")),
      audit.items
        .filter((event) => event.actionCode.includes("rips"))
        .slice(0, 2)
        .map((event) => `${event.actionCode}/${event.resultCode}`)
        .join(", ") || "(ninguna)"
    );
    scenario.record(
      "y el intento denegado también",
      audit.items.some((event) => event.resultCode === "denied"),
      "un rechazo sin huella es indistinguible de un intento que no ocurrió"
    );
  } finally {
    /*
      Las exportaciones en borrador se retiran: no son un hecho clinico, son un
      artefacto de reporte que nunca llego a generarse. Dejarlas convertiria la
      lista de exportaciones en un vertedero de pruebas.
    */
    for (const id of createdExports) {
      await billing.rpc("ripsExports/delete", { id }).catch(() => {
        scenario.record(`no se pudo retirar la exportación ${id}`, false);
      });
    }
  }

  return scenario;
}
