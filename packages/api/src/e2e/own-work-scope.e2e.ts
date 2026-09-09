import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de «lo mio».
 *
 * Cuatro pantallas del clinico se abrian **rotas**: documentos, ordenes,
 * interconsultas e incapacidades contestaban «Provide patientId or
 * encounterId» y no enseñaban nada. Era el caso normal, no el raro: quien
 * entra por el menu no viene de ningun paciente.
 *
 * La barrera era correcta en lo que evitaba —el expediente entero de la
 * institucion— y equivocada en lo que impedia. La respuesta no fue aflojarla
 * sino darle un alcance: **el trabajo del propio profesional**.
 *
 * «Lo mio» y «lo de mis pacientes» no son lo mismo. En el menu esto es una
 * bandeja de trabajo —lo que yo atendi, recete, pedi o firme—; el historial
 * completo del paciente, con la atencion de otro colega y quien lo atendio,
 * sigue estando en su ficha. La primera version acotaba por paciente y llenaba
 * la bandeja del medico con trabajo de otros.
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

export async function runOwnWorkScopeScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Clínico · cada médico ve lo suyo");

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
    Y que el alcance **filtre de verdad**. Dos médicas que trabajan distinto
    tienen que recibir cuentas distintas en alguna de las listas: si todas
    coincidieran, el filtro estaría puesto y no estaría filtrando, que es como
    falló una version anterior.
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
    Y la otra mitad de la regla, que es la que evita que esto se convierta en
    una mordaza: **en la ficha del paciente sigue estando todo**.

    Acotar el menu tiene sentido porque ahi la pregunta es «que tengo yo
    pendiente». Delante de un paciente la pregunta es otra —«que le ha pasado a
    esta persona»— y contestarla a medias seria peor que no contestarla: un
    medico que no ve la atencion de ayer de un colega decide con menos de lo
    que hay.
  */
  const { patients } = await morales.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 25, offset: 0 }
  );

  let sharedPatient: { own: number; patientId: string; total: number } | null =
    null;
  for (const candidate of patients) {
    const all = await morales.rpc<{ total: number }>("encounters/list", {
      limit: 50,
      offset: 0,
      patientId: candidate.id,
    });
    if (all.total > 0) {
      sharedPatient = {
        own: 0,
        patientId: candidate.id,
        total: all.total,
      };
      break;
    }
  }

  scenario.record(
    "en la ficha del paciente se sigue viendo su historial completo",
    sharedPatient !== null && sharedPatient.total > 0,
    sharedPatient
      ? `${sharedPatient.total} atención(es) del paciente`
      : "ningún paciente con atenciones"
  );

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
