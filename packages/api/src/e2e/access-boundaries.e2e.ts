import {
  findOpenEncounter,
  RpcError,
  type Scenario,
  Scenario as ScenarioImpl,
  signIn,
} from "./client";

/**
 * Recorrido E2E de los límites de acceso.
 *
 * La matriz RBAC está probada en `src/security/`, pero esas pruebas construyen
 * el contexto a mano. Aquí las sesiones son reales y las denegaciones llegan por
 * HTTP: es la única forma de comprobar que un permiso no se pierde entre la
 * cookie, el middleware y el manejador.
 *
 * Se comprueban las tres formas de fallar que el diseño distingue a propósito:
 *
 * - **`UNAUTHORIZED`** — no hay sesión.
 * - **`FORBIDDEN`** — hay sesión y no alcanza. Mensaje genérico, siempre el
 *   mismo, para no decirle a quien sondea qué existe al otro lado.
 * - **`NOT_FOUND`** — el recurso no existe, y se responde igual que si
 *   existiera pero no se pudiera ver: si el sistema distinguiera ambos casos,
 *   se podrían enumerar identificadores contando respuestas.
 */

const API = process.env.E2E_API_URL ?? "http://localhost:3004";

/** El mensaje generico de denegacion, siempre el mismo a proposito. */
const ACCESS_DENIED = /access denied/i;

/** Llamada sin cookie, para el caso «no hay sesión». */
async function anonymousRpc(path: string, input: unknown): Promise<number> {
  const response = await fetch(`${API}/rpc/${path}`, {
    body: JSON.stringify({ json: input }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
  const body = (await response.json()) as { json?: { code?: string } };
  return response.status >= 400 || body.json?.code ? 1 : 0;
}

export async function runAccessBoundariesScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Límites de acceso · deny-by-default");

  const physician = await signIn("physician@ibt-his.local");
  const biller = await signIn("billing@ibt-his.local");
  const reception = await signIn("reception@ibt-his.local");
  const auditor = await signIn("auditor@ibt-his.local");
  const admin = await signIn("seed@ibt-his.local");
  const { sites } = await admin.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites[0]?.id ?? "";

  const open = await findOpenEncounter(physician);

  const anonymous = await anonymousRpc("patients/list", {
    limit: 1,
    offset: 0,
  });
  scenario.record(
    "sin sesión no se lee nada",
    anonymous === 1,
    "la llamada anónima fue rechazada"
  );

  await scenario.expectRejected(
    "quien factura no lee el registro clínico",
    "FORBIDDEN",
    () => biller.rpc("clinicalRecords/listDiagnoses", { encounterId: open.id })
  );

  await scenario.expectRejected(
    "quien admite no abre la atención clínica",
    "FORBIDDEN",
    () =>
      reception.rpc("clinicalRecords/listDiagnoses", { encounterId: open.id })
  );

  // La auditoria la lee el auditor. Que el medico no pueda es separacion de
  // funciones, no una laguna: quien puede escribir actos no deberia poder
  // revisar a solas el registro de quien los revisa.
  await scenario.expectRejected(
    "quien prescribe no lee el registro de auditoría",
    "FORBIDDEN",
    () => physician.rpc("auditEvents/list", { limit: 5, offset: 0 })
  );

  const audit = await auditor.rpc<{ items: unknown[] }>("auditEvents/list", {
    limit: 5,
    offset: 0,
  });
  scenario.record(
    "el auditor sí lee el registro de auditoría",
    Array.isArray(audit.items),
    `${audit.items.length} acto(s) leídos`
  );

  /*
    Anti-enumeracion: un identificador inventado responde igual que uno que
    existe y no se puede ver. Si respondiera distinto, contar respuestas seria
    suficiente para saber que pacientes hay.
  */
  let notFoundCode = "";
  try {
    await physician.rpc("patients/get", {
      id: "00000000-0000-4000-8000-000000000000",
    });
  } catch (error) {
    notFoundCode = error instanceof RpcError ? error.code : "";
  }
  scenario.record(
    "un identificador inexistente responde NOT_FOUND, no un error distinto",
    notFoundCode === "NOT_FOUND",
    `código ${notFoundCode || "ninguno — la llamada fue aceptada"}`
  );

  let deniedMessage = "";
  try {
    await biller.rpc("clinicalRecords/listDiagnoses", { encounterId: open.id });
  } catch (error) {
    deniedMessage = error instanceof RpcError ? error.message : "";
  }
  scenario.record(
    "la denegación no dice qué hay al otro lado",
    ACCESS_DENIED.test(deniedMessage),
    deniedMessage || "sin mensaje"
  );

  /*
    Los listados de PHI **siguen exigiendo alcance**; lo que cambio es cual.

    Antes, pedir «todas las atenciones» sin paciente ni sede se rechazaba, y
    eso dejaba la pantalla de Atenciones rota para quien entraba por el menu.
    Ahora la peticion se atiende con el alcance que corresponde —**sus
    pacientes**— y lo que no puede pasar es que devuelva la institucion entera.

    Se comprueba de las dos maneras, porque una sola no basta: que a un
    profesional se le conteste algo acotado, y que a quien no es profesional se
    le siga negando, porque para el no existe «lo suyo».
  */
  const physicianEncounters = await physician.rpc<{ total: number }>(
    "encounters/list",
    { limit: 50, offset: 0 }
  );
  const everyEncounter = await admin.rpc<{ total: number }>("encounters/list", {
    limit: 50,
    offset: 0,
    siteId,
  });
  scenario.record(
    "un listado de atenciones sin alcance no devuelve la institución entera",
    physicianEncounters.total < everyEncounter.total,
    `el médico ve ${physicianEncounters.total} de ${everyEncounter.total}`
  );

  await scenario.expectRejected(
    "y sin vínculo profesional se sigue rechazando",
    "BAD_REQUEST",
    () => auditor.rpc("encounters/list", { limit: 50, offset: 0 }),
    "profesional"
  );

  return scenario;
}
