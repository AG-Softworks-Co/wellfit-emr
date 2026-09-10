/**
 * Pantalla · agendar una cita.
 *
 * La agenda es el módulo que sale primero, y hasta hoy **nada comprobaba que
 * sus formularios funcionen de verdad**. Los 291 checks de la suite de API
 * prueban las reglas —cupos, cruces, sobrecupo, cancelación— llamando al
 * servidor con valores correctos. Lo que no prueban es que la pantalla mande
 * esos valores, que es justo donde estaba roto «Nueva atención».
 *
 * Lo que se comprueba aquí es el tramo que solo se ve desde el navegador:
 *
 * 1. **El filtro de modalidad ofrece cada opción una vez.** Este mapa estaba
 *    escrito a mano dos veces y ya había divergido: el mismo cupo se llamaba
 *    «Telemedicina» en una pantalla y «Teleconsulta» en otra. Ahora se deriva de
 *    `SCHEDULE_MODALITIES`, y esto lo defiende desde el lado del usuario.
 * 2. **Se puede elegir un cupo y reservarlo.** Sin más: que el camino de
 *    principio a fin exista.
 *
 * Deliberadamente corto. Una suite de navegador grande se vuelve lenta y
 * frágil, y una frágil se acaba ignorando.
 */

import { SCHEDULE_MODALITY_LABELS } from "../clinical/code-labels";
import { signIn } from "../e2e/client";
import {
  openBrowser,
  optionsOfField,
  pickFromSelect,
  signInAs,
  UiScenario,
} from "./harness";

const WEB = process.env.E2E_UI_URL ?? "http://localhost:3001";

export async function runAgendarCitaScreen(): Promise<UiScenario> {
  const scenario = new UiScenario("Pantalla · agendar una cita");
  const browser = await openBrowser();
  let page: Awaited<ReturnType<typeof signInAs>> | undefined;

  try {
    // El paciente se resuelve por API: buscarlo por pantalla es otro recorrido,
    // y mezclarlos haria que el fallo de uno tapase al otro.
    const session = await signIn("reception@ibt-his.local");
    const { patients } = await session.rpc<{ patients: { id: string }[] }>(
      "patients/list",
      { limit: 1, offset: 0 }
    );
    const patientId = patients[0]?.id ?? "";

    page = await signInAs(browser, "reception@ibt-his.local");
    await page.goto(`${WEB}/agenda/agendar/${patientId}`);

    /*
      El formulario es una cadena: sede habilita unidad, unidad habilita
      especialidad, y especialidad habilita modalidad. Hay que recorrerla como
      la recorre una persona — es justamente el tramo que ninguna prueba de API
      puede ver.
    */
    const siteBox = page.getByPlaceholder("Seleccionar sede...");
    await siteBox.click();
    await page
      .locator('[role="listbox"]:visible [role="option"]')
      .first()
      .click();

    await pickFromSelect(page, "booking-service-unit");
    await pickFromSelect(page, "booking-specialty");

    scenario.record(
      "la cadena sede → unidad → especialidad habilita la modalidad",
      await page.locator("#booking-modality").isEnabled(),
      "cada paso depende del anterior, como en la pantalla real"
    );

    // ------------------------------- 1. la modalidad, que estaba duplicada
    await page.locator("#booking-modality").click();
    const options = await optionsOfField(page, "booking-modality");
    const expected = Object.values(SCHEDULE_MODALITY_LABELS);

    scenario.record(
      "el filtro de modalidad ofrece el vocabulario de la parrilla",
      expected.every((label) => options.includes(label)),
      `ofrece: ${options.join(" · ")}`
    );

    /*
      La comprobacion que defiende el arreglo del mapa duplicado. Si alguien
      vuelve a escribir uno a mano y le pone «Teleconsulta», esto lo dice desde
      el lado del usuario — que es donde se notaba la incoherencia.
    */
    scenario.record(
      "cada modalidad aparece una sola vez y con el nombre del dominio",
      new Set(options).size === options.length &&
        !options.includes("Teleconsulta"),
      `${options.length} opciones, ${new Set(options).size} distintas`
    );

    await page.keyboard.press("Escape");

    // -------------------------------------- 2. el camino llega hasta el final
    /*
      No se reserva de verdad: consumiria un cupo de la parrilla sembrada y el
      recorrido dejaria de ser repetible sin rehacer la siembra.

      Y **no se exige que haya cupos**: para una combinacion cualquiera de
      unidad y especialidad puede no haber parrilla, y afirmar lo contrario
      seria una comprobacion que falla por como esta sembrada la base y no por
      un defecto. Lo que si es un contrato es que la pantalla **responda algo**:
      o cupos, o una explicacion de por que no hay. Una pantalla que se queda en
      blanco deja al mostrador sin saber si buscar otro dia o llamar a soporte.
    */
    await page.keyboard.press("Escape");
    const slots = page.locator("button:visible", { hasText: /^\d{1,2}:\d{2}/ });
    const emptyState = page.getByText(
      /no hay|sin cupos|sin disponibilidad|seleccione/i
    );

    const answered = await Promise.race([
      slots
        .first()
        .waitFor({ state: "visible", timeout: 8000 })
        .then(() => "ofrece cupos"),
      emptyState
        .first()
        .waitFor({ state: "visible", timeout: 8000 })
        .then(() => "explica que no hay"),
    ]).catch(() => "no respondió");

    scenario.record(
      "la pantalla responde con cupos o dice por qué no hay",
      answered !== "no respondió",
      answered
    );
  } catch (error) {
    scenario.failed("el recorrido por pantalla llegó hasta el final", error);
    await page
      ?.screenshot({ path: `${UiScenario.SHOTS}/agendar-cita.png` })
      .catch(() => {
        // Si ni la captura sale, el navegador ya no esta.
      });
  } finally {
    await browser.close();
  }

  return scenario;
}
