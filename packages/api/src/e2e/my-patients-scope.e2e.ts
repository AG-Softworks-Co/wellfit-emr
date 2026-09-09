import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de «mis pacientes».
 *
 * Cuatro pantallas del clinico se abrian **rotas**: documentos, ordenes,
 * interconsultas e incapacidades contestaban «Provide patientId or
 * encounterId» y no enseñaban nada. Era el caso normal, no el raro: quien
 * entra por el menu no viene de ningun paciente.
 *
 * La barrera era correcta en lo que evitaba —el expediente entero de la
 * institucion— y equivocada en lo que impedia. La respuesta no fue aflojarla
 * sino darle un alcance: **los pacientes con los que existe relacion
 * asistencial** — una cita con ese profesional, o una atencion en la que
 * participa.
 *
 * Este recorrido existe porque el alcance es **SQL**, y el SQL solo se acusa
 * ejecutandolo. Ya paso una vez: la condicion parecia correcta y no filtraba
 * nada, porque al recorrer `encounter` por fuera y por dentro la correlacion se
 * comparaba consigo misma. Devolvia 10 y 10 donde tenian que ser 6 y 0, y solo
 * se vio cruzando la respuesta de la API con la base.
 */

interface Session {
  rpc<T>(path: string, input?: unknown): Promise<T>;
}

interface ListResponse {
  total: number;
}

/** Las cinco pantallas que se abren sin venir de un paciente. */
const CLINICAL_LISTS: readonly { label: string; path: string }[] = [
  { label: "atenciones", path: "encounters/list" },
  { label: "documentos clínicos", path: "clinicalDocuments/list" },
  { label: "órdenes y resultados", path: "serviceRequests/list" },
  { label: "interconsultas", path: "interconsultations/list" },
  { label: "incapacidades", path: "incapacityCertificates/list" },
  { label: "prescripciones", path: "medicationOrders/list" },
];

async function totalFor(session: Session, path: string): Promise<number> {
  const result = await session.rpc<ListResponse>(path, {
    limit: 100,
    offset: 0,
  });
  return result.total;
}

export async function runMyPatientsScopeScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Clínico · cada médico ve lo de los suyos");

  const morales = await signIn("morales@ibt-his.local");
  const vargas = await signIn("vargas@ibt-his.local");
  const auditor = await signIn("auditor@ibt-his.local");

  /*
    Lo primero que hay que defender es que **no se rompa**. El defecto no era
    que enseñara de mas: era que no enseñaba nada.
  */
  const moralesTotals: number[] = [];
  const vargasTotals: number[] = [];

  for (const list of CLINICAL_LISTS) {
    let opened = true;
    let detail = "";
    try {
      const mine = await totalFor(morales, list.path);
      const hers = await totalFor(vargas, list.path);
      moralesTotals.push(mine);
      vargasTotals.push(hers);
      detail = `Morales ${mine} · Vargas ${hers}`;
    } catch (error) {
      opened = false;
      detail = (error as Error).message;
    }

    scenario.record(
      `${list.label}: se abre sin filtro, en vez de exigir un paciente`,
      opened,
      detail
    );
  }

  /*
    Y que el alcance **filtre de verdad**. Dos médicas con pacientes distintos
    tienen que recibir cuentas distintas en alguna de las listas: si todas
    coincidieran, el filtro estaría puesto y no estaría filtrando, que es como
    fallo la primera version.
  */
  const differsSomewhere = moralesTotals.some(
    (value, index) => value !== vargasTotals[index]
  );
  scenario.record(
    "y lo que ve cada una no es lo mismo",
    differsSomewhere,
    CLINICAL_LISTS.map(
      (list, index) =>
        `${list.label}: ${moralesTotals[index]}/${vargasTotals[index]}`
    ).join(" · ")
  );

  /*
    La comprobacion que habria cazado el fallo de la correlacion: entonces cada
    medica recibia **las diez** interconsultas de la institucion. Que una vea
    cero donde la otra ve varias es la prueba de que el filtro filtra; si
    dejara de hacerlo en silencio, ese cero se convertiria en el total.

    No se compara contra una cuenta administrativa: `seed@` tambien esta ligada
    a una profesional, asi que tambien recibe «los suyos» y no el total.
  */
  const interIndex = CLINICAL_LISTS.findIndex(
    (list) => list.path === "interconsultations/list"
  );
  scenario.record(
    "y una puede ver cero donde la otra ve varias",
    vargasTotals[interIndex] === 0 && (moralesTotals[interIndex] ?? 0) > 0,
    `interconsultas: Morales ${moralesTotals[interIndex]} · Vargas ${vargasTotals[interIndex]}`
  );

  /*
    Y que cada fila diga **de quien es**. En la pantalla salia el identificador
    crudo del paciente —o nada— y habia que abrir una por una para saberlo.
  */
  const named: [string, string][] = [
    ["documentos clínicos", "clinicalDocuments/list"],
    ["interconsultas", "interconsultations/list"],
    ["incapacidades", "incapacityCertificates/list"],
    ["prescripciones", "medicationOrders/list"],
  ];
  for (const [label, path] of named) {
    const page = await morales.rpc<{
      documents?: { patientName: string | null }[];
      items?: { patientName: string | null }[];
    }>(path, { limit: 20, offset: 0 });
    const rows = page.items ?? page.documents ?? [];
    scenario.record(
      `${label}: cada fila dice de qué paciente es`,
      rows.length === 0 || rows.every((row) => Boolean(row.patientName)),
      rows.at(0)?.patientName ?? "lista vacía"
    );
  }

  /*
    Quien tiene permiso clinico pero no es profesional no tiene «lo suyo». Se
    le explica, en vez de devolverle una lista vacia que parecería que no hay
    nada registrado.
  */
  for (const list of CLINICAL_LISTS) {
    await scenario.expectRejected(
      `${list.label}: sin vínculo profesional se explica por qué`,
      "BAD_REQUEST",
      () => auditor.rpc(list.path, { limit: 10, offset: 0 }),
      "profesional"
    );
  }

  return scenario;
}
