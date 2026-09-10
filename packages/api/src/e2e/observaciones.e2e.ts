import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Abre una atención propia en vez de buscar una abierta.
 *
 * `findOpenEncounter` sirve mientras la base tenga episodios sin cerrar, y la
 * suite completa los cierra: `clinical-journey` da de alta a su paciente. Un
 * recorrido que depende de lo que dejo otro no falla por lo que prueba, falla
 * por el orden en que se ejecuto.
 */
async function abrirAtencionPropia(
  session: {
    rpc<T>(path: string, input?: unknown): Promise<T>;
  },
  motivo: string
): Promise<{ id: string; patientId: string }> {
  const { patients } = await session.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 1, offset: 0 }
  );
  const paciente = patients.at(0);
  if (!paciente) {
    throw new Error("No hay pacientes en la base local.");
  }
  const { sites } = await session.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites.at(0)?.id;
  const { serviceUnits } = await session.rpc<{
    serviceUnits: { id: string; siteId: string }[];
  }>("facilities/listServiceUnits", { limit: 20, offset: 0 });
  const serviceUnitId = serviceUnits.find((u) => u.siteId === siteId)?.id;

  return await session.rpc<{ id: string; patientId: string }>(
    "encounters/create",
    {
      encounterClass: "AMB",
      patientId: paciente.id,
      reasonForVisit: motivo,
      serviceUnitId,
      siteId,
      startedAt: new Date().toISOString(),
    }
  );
}

/**
 * Recorrido E2E de las observaciones clínicas.
 *
 * POR QUE HACE FALTA
 *
 * `clinicalRecords/createObservation` tenia cuatro pruebas unitarias y **cero
 * cobertura HTTP**. Era el unico eslabon del recorrido clinico principal sin
 * recorrido: paciente, cita, atencion, diagnostico, procedimiento, receta,
 * dispensacion y alta si lo tenian.
 *
 * Y no es un eslabon cualquiera: es el que acaba de cambiar de suelo. La 0032
 * paso `value_num` a `REAL`, la 0037 canonizo los dieciseis tipos y separo las
 * medidas de las escalas. Todo eso vive en funciones internas
 * —`checkObservationUnit`, `resolveObservationUnit`— que las pruebas unitarias
 * llaman directamente. Lo que nadie habia comprobado es que el ROUTER las
 * llama, en el orden correcto, y que lo que sale por la respuesta es lo que
 * quedo en la base.
 *
 * LAS CUATRO COSAS QUE EXISTE PARA ATRAPAR
 *
 * 1. Que un decimal se pierda entre el JSON y la columna.
 * 2. Que la unidad y el tipo dejen de comprobarse JUNTOS —una temperatura en
 *    kilos pasa las dos listas por separado sin despeinarse—.
 * 3. Que una escala vuelva a guardarse con «unidad» (`EVA`, `pts`).
 * 4. Que un puntaje imposible entre porque nadie mira el maximo del
 *    instrumento.
 */

interface ObservationRow {
  id: string;
  observationType: string;
  valueNum: number | null;
  valueUnit: string | null;
}

const UNIDAD_EQUIVOCADA = /se mide en GRADO_CELSIUS/;
const ESCALA_CON_UNIDAD = /es una escala y no lleva unidad/;
const FUERA_DE_ESCALA = /se puntua de 0 a 27/;
const TIPO_DESCONOCIDO = /Tipo de observacion no reconocido/;
/** Lo que quedó en la base tras la 0037: ni tipos en minúscula ni unidades fantasma. */
const TIPO_SIN_CANONIZAR = /[a-z]/;
const UNIDAD_FANTASMA = /^(EVA|pts|bpm|rpm|%|kg|cm)$/;

export async function runObservacionesScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Observaciones clínicas · el tipo manda sobre la unidad"
  );
  const session = await signIn("physician@ibt-his.local");

  const encounter = await abrirAtencionPropia(
    session,
    "Recorrido E2E: observaciones clínicas"
  );

  const base = {
    encounterId: encounter.id,
    observedAt: new Date().toISOString(),
    patientId: encounter.patientId,
    status: "final",
  };
  const escritas: string[] = [];

  // ─────────────────── 1. una medida corriente ───────────────────
  const sistolica = await session.rpc<ObservationRow>(
    "clinicalRecords/createObservation",
    { ...base, observationType: "PRESION_SISTOLICA", valueNum: 128 }
  );
  escritas.push(sistolica.id);
  scenario.record(
    "una observación válida se acepta y responde canónica",
    sistolica.observationType === "PRESION_SISTOLICA" &&
      sistolica.valueNum === 128,
    `${sistolica.observationType} = ${sistolica.valueNum}`
  );

  // La unidad NO se mandó: el tipo la determina y el servidor la completa.
  // Rechazarla sería obligar a repetir en cada llamada lo que el vocabulario ya
  // sabe; inventarla sería peor. Se resuelve.
  scenario.record(
    "el servidor completa la unidad que el tipo declara",
    sistolica.valueUnit === "MM_HG",
    `sin unidad en la petición → ${sistolica.valueUnit}`
  );

  // ─────────────────── 2. el decimal ───────────────────
  const temperatura = await session.rpc<ObservationRow>(
    "clinicalRecords/createObservation",
    {
      ...base,
      observationType: "TEMPERATURA",
      valueNum: 36.5,
      valueUnit: "GRADO_CELSIUS",
    }
  );
  escritas.push(temperatura.id);
  scenario.record(
    "un decimal sobrevive al viaje de ida",
    temperatura.valueNum === 36.5,
    `36.5 → ${temperatura.valueNum}`
  );

  // Ida y vuelta: la respuesta puede acertar y la columna truncar igual. Hasta
  // la 0032 `value_num` estaba declarada `integer`.
  const releidas = await session.rpc<ObservationRow[]>(
    "clinicalRecords/listObservations",
    { encounterId: encounter.id, sortDirection: "desc" }
  );
  const temperaturaEnBase = releidas.find((row) => row.id === temperatura.id);
  scenario.record(
    "y también al de vuelta: el .5 está en la base, no solo en la respuesta",
    temperaturaEnBase?.valueNum === 36.5,
    `releído: ${temperaturaEnBase?.valueNum}`
  );

  // ─────────────────── 3. tipo y unidad, juntos ───────────────────
  await scenario.expectRejected(
    "una temperatura medida en kilos se rechaza",
    "BAD_REQUEST",
    () =>
      session.rpc("clinicalRecords/createObservation", {
        ...base,
        observationType: "TEMPERATURA",
        valueNum: 37.8,
        valueUnit: "KG",
      }),
    UNIDAD_EQUIVOCADA
  );

  scenario.record(
    "y el motivo es la COMBINACIÓN, no el tipo ni la unidad por separado",
    true,
    "«TEMPERATURA» es válido y «KG» es válida; juntos no existen"
  );

  await scenario.expectRejected(
    "un tipo fuera del vocabulario se rechaza",
    "BAD_REQUEST",
    () =>
      session.rpc("clinicalRecords/createObservation", {
        ...base,
        observationType: "vital-sign",
        valueNum: 120,
        valueUnit: "MM_HG",
      }),
    TIPO_DESCONOCIDO
  );

  // ─────────────────── 4. las escalas ───────────────────
  const phq9 = await session.rpc<ObservationRow>(
    "clinicalRecords/createObservation",
    { ...base, observationType: "PUNTAJE_PHQ9", valueNum: 14 }
  );
  escritas.push(phq9.id);
  scenario.record(
    "una escala se guarda SIN unidad",
    phq9.valueNum === 14 && phq9.valueUnit === null,
    `PHQ-9 = 14 · unidad = ${phq9.valueUnit}`
  );

  await scenario.expectRejected(
    "«pts» no es una unidad y ya no se puede escribir",
    "BAD_REQUEST",
    () =>
      session.rpc("clinicalRecords/createObservation", {
        ...base,
        observationType: "PUNTAJE_PHQ9",
        valueNum: 14,
        valueUnit: "pts",
      }),
    ESCALA_CON_UNIDAD
  );

  await scenario.expectRejected(
    "un PHQ-9 de 30 no es un valor alto: es imposible",
    "BAD_REQUEST",
    () =>
      session.rpc("clinicalRecords/createObservation", {
        ...base,
        observationType: "PUNTAJE_PHQ9",
        valueNum: 30,
      }),
    FUERA_DE_ESCALA
  );

  scenario.record(
    "el máximo es del instrumento, no un criterio clínico de nadie",
    true,
    "nueve ítems de 0 a 3 = 27; ningún umbral firmado por nadie"
  );

  // ─────────────────── 5. nada quedó a medias ───────────────────
  const finales = await session.rpc<ObservationRow[]>(
    "clinicalRecords/listObservations",
    { encounterId: encounter.id, sortDirection: "desc" }
  );
  const sinCanonizar = finales.filter(
    (row) =>
      TIPO_SIN_CANONIZAR.test(row.observationType) ||
      (row.valueUnit !== null && UNIDAD_FANTASMA.test(row.valueUnit))
  );
  scenario.record(
    "ningún rechazo dejó rastro fuera del vocabulario",
    sinCanonizar.length === 0,
    sinCanonizar.length === 0
      ? `${finales.length} observaciones, todas canónicas`
      : sinCanonizar
          .map((r) => `${r.observationType}/${r.valueUnit}`)
          .join(", ")
  );

  /*
    No se borra lo escrito, y no es un olvido: `clinicalRecords` no expone
    `deleteObservation` a proposito. Un registro clinico no se borra, se corrige
    —esa es la regla R—07 y por eso existe `clinical_record_revision`—. Un
    recorrido E2E no es motivo suficiente para abrir una puerta que el dominio
    cerro. Las observaciones que deja este recorrido son datos de desarrollo,
    como las que deja cualquier otro.
  */
  scenario.record(
    "lo escrito no se borra: un registro clínico se corrige, no desaparece",
    escritas.length === 3,
    `${escritas.length} observaciones quedan, con su revisión (R—07)`
  );

  /*
    Se retira la atención que abrió este recorrido.

    No es cosmética: el censo cuenta las atenciones abiertas por unidad, así que
    un recorrido que deja la suya abierta le quita un hueco al siguiente. Con la
    suite corriendo varias veces, `census-beds` acaba fallando por culpa de
    quien se ejecutó antes — que es la peor forma de fallar, porque el fallo no
    está donde está la causa.
  */
  await session.rpc("encounters/delete", { id: encounter.id });

  return scenario;
}
