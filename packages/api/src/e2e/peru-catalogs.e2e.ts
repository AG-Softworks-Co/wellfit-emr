import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de los padrones peruanos.
 *
 * Sustituye a `RIPS · exportar es privilegiado, y la pila es colombiana`, que
 * comprobaba que el generador de un informe colombiano se negaba a producirlo.
 * Ya no hay informe colombiano ni catálogos de SISPRO: lo que hay que defender
 * ahora es lo contrario —que **sí** hay padrón peruano, que es el oficial, y
 * que nada se puede codificar fuera de él—.
 *
 * Las tres cosas que este recorrido existe para atrapar:
 *
 * 1. **Que un padrón se quede a medias sin que nadie lo note.** Un selector de
 *    distritos con la mitad de los distritos no da error: ofrece opciones, y
 *    las que faltan no se distinguen de las que no existen. Por eso se fijan
 *    las cifras del padrón oficial.
 * 2. **Que vuelva a colarse un código de otro país.** Un CUPS colombiano en un
 *    procedimiento peruano pasa cualquier validación de formato.
 * 3. **Que un catálogo provisional se presente como oficial.** Es la diferencia
 *    entre un hueco declarado y una afirmación que nadie firmó.
 */

interface CatalogRow {
  authority: string;
  code: string;
  entryCount: number;
  legalBasis: string | null;
  status: string;
  statusReason: string | null;
}

interface EntryRow {
  code: string;
  level: string;
  name: string;
  parentCode: string | null;
}

/** Un CUPS de verdad: consulta de primera vez por medicina general en Colombia. */
const CUPS_COLOMBIANO = "890201";

export async function runPeruCatalogsScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Padrones peruanos · el código es de aquí");
  const session = await signIn("physician@ibt-his.local");

  const { catalogs } = await session.rpc<{ catalogs: CatalogRow[] }>(
    "peruReference/listCatalogs"
  );
  const byCode = new Map(catalogs.map((catalog) => [catalog.code, catalog]));

  scenario.record(
    "los padrones cargados son peruanos, y dicen de quién son",
    ["UBIGEO", "CPMS", "CIE10"].every(
      (code) => byCode.get(code)?.status === "official"
    ),
    catalogs
      .map((catalog) => `${catalog.code} (${catalog.authority})`)
      .join(" · ")
  );

  scenario.record(
    "el de procedimientos es el del MINSA, con su resolución",
    byCode.get("CPMS")?.legalBasis?.includes("RM 550-2023") === true,
    byCode.get("CPMS")?.legalBasis ?? "sin norma declarada"
  );

  /*
    Un puente que se presenta como padron es peor que un hueco: quien elige un
    codigo se lo cree. El de sustancias lo es —la lista salio del catalogo que
    hacia de puente, no del petitorio de DIGEMID— y tiene que decirlo.
  */
  const atc = byCode.get("ATC");
  scenario.record(
    "y el que es provisional lo dice, y explica por qué",
    atc?.status === "provisional" && (atc?.statusReason?.length ?? 0) > 40,
    `${atc?.status ?? "?"}: ${atc?.statusReason?.slice(0, 90) ?? "sin explicación"}…`
  );

  // ------------------- UBIGEO: la división política completa
  /*
    Las cifras del padron del INEI, fijadas. Si se cargara a medias, el selector
    de distrito se abriria igual y nadie sabria que le faltan provincias enteras.
  */
  const niveles = await Promise.all(
    (["department", "province", "district"] as const).map(async (level) => {
      const page = await session.rpc<{ total: number }>(
        "peruReference/listEntries",
        { catalogCode: "UBIGEO", levels: [level], limit: 1 }
      );
      return [level, page.total] as const;
    })
  );
  const totales = Object.fromEntries(niveles);

  scenario.record(
    "el UBIGEO trae los 25 departamentos, 196 provincias y 1.891 distritos",
    totales.department === 25 &&
      totales.province === 196 &&
      totales.district === 1891,
    `${totales.department} · ${totales.province} · ${totales.district}`
  );

  const { entries: limaDistritos } = await session.rpc<{
    entries: EntryRow[];
  }>("peruReference/listEntries", {
    catalogCode: "UBIGEO",
    levels: ["district"],
    limit: 200,
    parentCode: "1501",
  });
  scenario.record(
    "y se puede bajar de provincia a distrito: Lima tiene sus 43",
    limaDistritos.length === 43 &&
      limaDistritos.some((entry) => entry.name === "MIRAFLORES"),
    `${limaDistritos.length} distritos en la provincia de Lima`
  );

  /*
    La comprobacion que atrapa el regreso de la geografia colombiana. «MEDELLIN»
    no puede resolverse: si algun dia vuelve a estar, es que alguien recargo la
    tabla `Municipio` de SISPRO.
  */
  const { total: medellin } = await session.rpc<{ total: number }>(
    "peruReference/listEntries",
    { catalogCode: "UBIGEO", limit: 1, search: "MEDELLIN" }
  );
  scenario.record(
    "y ningún municipio colombiano se resuelve como lugar del Perú",
    medellin === 0,
    `«MEDELLIN» devuelve ${medellin} resultados`
  );

  // ------------------- lo que se puede escribir en una historia
  /*
    Un episodio y su paciente **de verdad**. Con un identificador inventado, la
    llamada fallaria igual al insertar y la comprobacion pasaria en verde sin
    haber llegado nunca a la validacion del codigo: seria un falso verde que
    sobrevive al dia que la barrera desaparezca.
  */
  const encounter = await session.rpc<{
    encounters: { id: string; patientId: string }[];
  }>("encounters/list", { limit: 1, offset: 0 });
  const encounterId = encounter.encounters.at(0)?.id ?? "";
  const patientId = encounter.encounters.at(0)?.patientId ?? "";

  await scenario.expectRejected(
    "un procedimiento CUPS colombiano no se puede registrar",
    "BAD_REQUEST",
    () =>
      session.rpc("clinicalRecords/createProcedure", {
        procedureCode: CUPS_COLOMBIANO,
        description: "Recorrido E2E: código CUPS de Colombia.",
        encounterId,
        patientId,
        status: "completed",
      }),
    // El mensaje tiene que nombrar el padron: «codigo invalido» a secas obliga
    // a adivinar contra que se comprobo.
    "CPMS"
  );

  await scenario.expectRejected(
    "ni una certeza diagnóstica del vocabulario colombiano",
    "BAD_REQUEST",
    () =>
      session.rpc("clinicalRecords/createDiagnosis", {
        code: "I10X",
        codeSystem: "CIE10",
        description: "Recorrido E2E: certeza «01» de la Resolución 2275.",
        diagnosisCertainty: "01",
        encounterId,
      }),
    "Certeza diagnóstica inválida"
  );

  // ------------------- y lo que sí
  const { entries: consultas } = await session.rpc<{ entries: EntryRow[] }>(
    "peruReference/listEntries",
    {
      catalogCode: "CPMS",
      levels: ["procedure"],
      limit: 5,
      search: "99202",
    }
  );
  scenario.record(
    "el procedimiento equivalente peruano sí existe, y es del CPMS",
    consultas.some((entry) => entry.code === "99202"),
    consultas.at(0)?.name.slice(0, 80) ?? "no encontrado"
  );

  const { total: cie10 } = await session.rpc<{ total: number }>(
    "peruReference/listEntries",
    { catalogCode: "CIE10", levels: ["subcategory"], limit: 1, search: "E119" }
  );
  scenario.record(
    "y la CIE-10 del MINSA resuelve un diagnóstico corriente",
    cie10 > 0,
    `E11.9 (diabetes tipo 2 sin complicaciones): ${cie10} coincidencia(s)`
  );

  return scenario;
}
