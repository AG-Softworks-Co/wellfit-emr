/**
 * Regresión · «Nueva atención» tiene que poder crear una atención.
 *
 * **Esta es la primera comprobación de la suite por una razón: es un fallo
 * demostrado convertido en prueba, y eso vale más que tres hipotéticos.**
 *
 * El defecto: el selector «Clase de atención» estaba conectado al catálogo RIPS
 * `GrupoServicios`, que ofrece `01`–`05` (Consulta externa, Internación,
 * Quirúrgico…). El servidor valida ese campo contra `AMB/EMER/IMP/OBSENC`. Cada
 * envío del formulario se rechazaba, así que **el formulario no podía crear
 * ninguna atención**, y llevaba así sin que nadie lo notara: el seed y la agenda
 * crean episodios por otros caminos.
 *
 * Lo que se comprueba, en este orden:
 *
 * 1. El desplegable ofrece **el vocabulario del dominio**, no un catálogo ajeno.
 *    Es la causa: si vuelve a apuntar a `GrupoServicios`, esto se pone rojo
 *    antes de que nadie llegue a enviar nada.
 * 2. Ofrece **cada opción una sola vez**. El mapa de etiquetas tenía ocho
 *    entradas para un vocabulario de cuatro y el desplegable se construía desde
 *    él: «Ambulatoria» salía dos veces y había una «Virtual» que el servidor
 *    rechaza.
 * 3. Y el formulario **envía y el servidor acepta**. Es la comprobación que de
 *    verdad reproduce el fallo: las dos anteriores podrían pasar y seguir sin
 *    poder guardar.
 */

import { signIn } from "../e2e/client";
import {
  openBrowser,
  optionsOf,
  pickFromSelect,
  searchAndPick,
  signInAs,
  UiScenario,
} from "./harness";

/** Las cuatro clases que el dominio admite, como las pinta la pantalla. */
const EXPECTED = ["Ambulatoria", "Urgencias", "Hospitalizacion", "Observacion"];

/** Cómo se reconoce la atención que crea este recorrido. */
const REASON = "Regresión E2E de pantalla · «Nueva atención»";

/**
 * Deshace lo que el recorrido crea.
 *
 * Se borra por HTTP y no por pantalla porque la pantalla no ofrece borrar una
 * atención —y hace bien: una atención es un hecho clínico—. Esta se borra
 * porque **no es un hecho clínico, es residuo de una prueba**, y se reconoce
 * por su motivo de consulta.
 *
 * Si la limpieza falla, queda como comprobación en rojo. Un `.catch()` que se
 * traga el fallo de la limpieza convierte una prueba en un generador silencioso
 * de basura — ya pasó una vez, con dos citas huérfanas que nadie borró.
 */
async function cleanUp(scenario: UiScenario): Promise<void> {
  try {
    const session = await signIn("physician@ibt-his.local");

    /*
      El listado exige acotar por sede o paciente: sin eso, un rol sin alcance
      global veria atenciones que no le tocan. Se acota por la sede primera,
      que es la que el recorrido usa.
    */
    const { sites } = await session.rpc<{ sites: { id: string }[] }>(
      "facilities/listSites",
      { limit: 1, offset: 0 }
    );
    const siteId = sites[0]?.id ?? "";

    const { encounters } = await session.rpc<{
      encounters: { id: string; reasonForVisit: string }[];
    }>("encounters/list", { limit: 50, offset: 0, siteId });

    const mine = encounters.filter((row) => row.reasonForVisit === REASON);
    for (const row of mine) {
      await session.rpc("encounters/delete", { id: row.id });
    }

    const { encounters: after } = await session.rpc<{
      encounters: { reasonForVisit: string }[];
    }>("encounters/list", { limit: 50, offset: 0, siteId });

    /*
      No basta con haber pedido el borrado: hay que comprobar que borro. Es el
      paso que faltaba la vez que dos citas de sonda se quedaron en la base
      porque el endpoint no existia y el `.catch()` lo tapo.
    */
    scenario.record(
      "el recorrido deshace la atención que crea",
      after.every((row) => row.reasonForVisit !== REASON),
      `${mine.length} retirada(s)`
    );
  } catch (error) {
    scenario.failed("el recorrido deshace la atención que crea", error);
  }
}

export async function runNuevaAtencionRegression(): Promise<UiScenario> {
  const scenario = new UiScenario(
    "Pantalla · «Nueva atención» crea una atención"
  );
  const browser = await openBrowser();

  let page: Awaited<ReturnType<typeof signInAs>> | undefined;

  try {
    page = await signInAs(browser, "physician@ibt-his.local");
    await page.goto(`${process.env.E2E_UI_URL ?? "http://localhost:3001"}/encounters`);

    await page.getByRole("button", { name: "Nueva atención" }).click();

    // ------------------------------------- 1. de dónde salen las opciones
    await page.locator("#encounterClass").click();
    const options = await optionsOf(page);

    scenario.record(
      "el desplegable de clase ofrece el vocabulario del dominio",
      EXPECTED.every((label) => options.includes(label)),
      `ofrece: ${options.join(" · ")}`
    );

    /*
      La comprobacion que habria cazado el defecto original. `GrupoServicios`
      trae «Consulta externa», «Internacion», «Quirurgico» — palabras que no
      estan en el vocabulario del episodio y que el servidor rechaza.
    */
    scenario.record(
      "y no las de un catálogo ajeno",
      !options.some((label) =>
        ["Consulta externa", "Internación", "Quirúrgico"].includes(label)
      ),
      "GrupoServicios (01–05) no debe alimentar este campo"
    );

    // --------------------------------------- 2. cada opción, una sola vez
    scenario.record(
      "cada opción aparece exactamente una vez",
      new Set(options).size === options.length &&
        options.length === EXPECTED.length,
      `${options.length} opciones, ${new Set(options).size} distintas`
    );

    // ------------------------------------------- 3. y el servidor acepta
    await page
      .locator('[role="option"]:visible')
      .filter({ hasText: "Ambulatoria" })
      .first()
      .click();

    /*
      El paciente es un buscador, no una lista: hay diez mil fichas y un
      desplegable con todas seria inservible. Se teclea y se elige, que es lo
      que hace una persona.
    */
    const patient = await searchAndPick(page, "patientId", "a");
    const site = await pickFromSelect(page, "siteId");

    // La unidad depende de la sede: hasta elegirla, su lista esta vacia.
    await pickFromSelect(page, "serviceUnitId");

    scenario.record(
      "los selectores dependientes se rellenan como los rellena una persona",
      Boolean(patient && site),
      `${patient} · ${site}`
    );

    await page
      .getByPlaceholder("Describa el motivo de consulta")
      .fill(REASON);

    await page.getByRole("button", { name: "Guardar atención" }).click();

    /*
      El servidor devolvia «Clase de atencion no valida: use AMB, EMER, IMP,
      OBSENC» en cada envio. Si vuelve a pasar, el aviso de error saldra en
      pantalla y esta espera se agotara — que es exactamente lo que queremos que
      ocurra.
    */
    const errorToast = page.getByText(/Clase de atención no válida/i);
    const saved = await Promise.race([
      page
        .getByRole("button", { name: "Nueva atención" })
        .waitFor({ state: "visible" })
        .then(() => "guardó"),
      errorToast.waitFor({ state: "visible" }).then(() => "rechazó"),
    ]).catch((error) => `no resolvió: ${String(error).slice(0, 80)}`);

    scenario.record(
      "el formulario envía y el servidor acepta",
      saved === "guardó",
      saved === "guardó"
        ? "la atención se creó desde la pantalla"
        : `resultado: ${saved}`
    );
    await cleanUp(scenario);
  } catch (error) {
    scenario.failed("el recorrido por pantalla llegó hasta el final", error);
    await page
      ?.screenshot({ path: `${UiScenario.SHOTS}/nueva-atencion.png` })
      .catch(() => {
        // Si ni la captura sale, el navegador ya no esta: el error lo dice.
      });
  } finally {
    await browser.close();
  }

  return scenario;
}
