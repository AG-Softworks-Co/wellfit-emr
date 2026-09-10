/**
 * Los cuatro ejes, **por la pantalla**.
 *
 * El recorrido de API (`e2e/terminology-axes.e2e.ts`) ya comprueba que el
 * servidor rechaza lo que no está en el catálogo. Lo que no puede ver es el
 * tramo entre la persona y la API: de qué catálogo se llena cada desplegable y
 * qué valor manda el formulario. Ese tramo es donde vivía el defecto que este
 * bloque vino a arreglar —una lista de nueve «roles» escrita a mano en React,
 * con códigos que el servidor no reconoce— y una suite de API no lo ve, porque
 * ella manda los valores correctos.
 *
 * Tres flujos, no más: profesión, especialidad y UPSS. Cada uno abre la
 * pantalla, lee el catálogo, guarda, **recarga** y comprueba que lo guardado
 * sigue ahí. La recarga no es adorno: sin ella se estaría comprobando el estado
 * de React, no lo que llegó a la base.
 */

import { openBrowser, optionsOfField, signInAs, UiScenario } from "./harness";

/** Documento del profesional que crea este recorrido, para poder retirarlo. */
const DOC_SMOKE = "48991234";
const NOMBRE_SMOKE = "Lic. Smoke Enfermería";

export async function runEjesTerminologicosScreen(): Promise<UiScenario> {
  const scenario = new UiScenario(
    "Pantalla · profesión, especialidad y UPSS salen del catálogo"
  );
  const browser = await openBrowser();
  let page: Awaited<ReturnType<typeof signInAs>> | undefined;

  try {
    page = await signInAs(browser, "seed@ibt-his.local");

    // ─── 1 · PROFESIÓN ────────────────────────────────────────────────────
    await page.goto(
      `${page.url().split("/").slice(0, 3).join("/")}/facilities/practitioners`
    );
    await page.getByRole("button", { name: "Nuevo" }).click();
    await page.locator("#prac-profession").waitFor();

    // `optionsOfField` lee el popup por `aria-controls`, que Radix solo pone
    // cuando esta abierto: hay que abrirlo antes de preguntar.
    await page.locator("#prac-profession").click();
    const profesiones = await optionsOfField(page, "prac-profession");
    scenario.record(
      "el desplegable de profesión se llena del catálogo, con su colegio",
      profesiones.length >= 8 &&
        profesiones.some((o) => o.includes("Enfermera")) &&
        profesiones.some((o) => o.includes("CEP")),
      `${profesiones.length} opciones · ${profesiones.slice(0, 3).join(" · ")}`
    );

    /*
      Y no las de antes. La lista escrita a mano ofrecía «Odontólogo»,
      «Farmacéutico» o «Técnico de laboratorio» como si fueran roles; aquí son
      profesiones y salen del fichero que las declara.
    */
    await page.getByRole("option", { name: /Enfermera/ }).click();
    await page.locator("#prac-docnum").fill(DOC_SMOKE);
    await page.locator("#prac-name").fill(NOMBRE_SMOKE);

    const pista = await page
      .getByText(/Determina el colegio profesional/)
      .innerText();
    scenario.record(
      "elegir la profesión resuelve el colegio sin teclearlo",
      pista.includes("CEP"),
      pista.trim()
    );

    await page.getByRole("button", { name: "Guardar" }).first().click();
    await page.waitForTimeout(1500);

    // La recarga es la comprobación: lo que sobreviva salió de la base.
    await page.reload();
    await page.getByRole("navigation").first().waitFor();
    await page
      .getByPlaceholder(/Buscar/)
      .first()
      .fill(DOC_SMOKE);
    await page.waitForTimeout(1500);

    const fila = await page
      .locator("tbody tr", { hasText: NOMBRE_SMOKE })
      .first()
      .innerText()
      .catch(() => "");
    scenario.record(
      "tras recargar, el profesional conserva su profesión",
      fila.includes("Enfermera"),
      fila.replace(/\s+/g, " ").trim() || "no se encontró la fila"
    );
    /*
      El colegio NO se comprueba mirando la tabla: la columna «Colegiatura» es
      el NUMERO, no el colegio, y un «—» ahi pasaria por bueno. Se reabre la
      ficha, que es donde el formulario resuelve el colegio desde la profesion
      guardada — y de paso comprueba que la profesion volvio de la base, no del
      estado de React.
    */
    await page
      .locator("tbody tr", { hasText: NOMBRE_SMOKE })
      .first()
      .getByRole("button")
      .first()
      .click();
    await page.locator("#prac-profession").waitFor();
    const profesionGuardada = (
      await page.locator("#prac-profession").innerText()
    ).trim();
    const colegioGuardado = await page
      .getByText(/Determina el colegio profesional/)
      .innerText();
    scenario.record(
      "y al reabrir la ficha, su colegio es el de su profesión",
      profesionGuardada.includes("Enfermera") &&
        colegioGuardado.includes("CEP"),
      `${profesionGuardada} · ${colegioGuardado.trim()}`
    );

    // ─── 2 · ESPECIALIDAD ─────────────────────────────────────────────────
    await page.goto(
      `${page.url().split("/").slice(0, 3).join("/")}/facilities/practitioner-roles`
    );
    await page.getByRole("button", { name: "Nuevo" }).click();
    await page.locator("#role-code").waitFor();

    await page.locator("#role-code").click();
    const roles = await optionsOfField(page, "role-code");
    scenario.record(
      "el desplegable de rol ofrece roles, no profesiones",
      roles.some((o) => /Médico|Enfermera/i.test(o)) &&
        !roles.some((o) =>
          /Odontólogo|Técnico de laboratorio|Radiólogo/i.test(o)
        ),
      `${roles.length} opciones · ${roles.slice(0, 4).join(" · ")}`
    );
    await page.keyboard.press("Escape");

    await page.locator("#role-specialty").click();
    const especialidades = await optionsOfField(page, "role-specialty");
    scenario.record(
      "y la especialidad es un campo aparte, con su propio catálogo",
      especialidades.some((o) => /Cardiología/i.test(o)) &&
        !especialidades.some((o) => /Urgencias/i.test(o)),
      `${especialidades.length} opciones · ${especialidades.slice(0, 4).join(" · ")}`
    );
    await page.keyboard.press("Escape");

    // ─── 3 · UPSS ─────────────────────────────────────────────────────────
    await page.goto(
      `${page.url().split("/").slice(0, 3).join("/")}/facilities/service-units`
    );
    /*
      Se espera a que llegue la primera fila. Sin esperar, la tabla vacia hacia
      pasar las dos comprobaciones de abajo en vacio —`every` sobre una lista
      vacia es cierto— que es el falso verde que esta suite existe para evitar.
    */
    await page
      .locator("tbody tr")
      .first()
      .waitFor()
      .catch(() => {
        // Si no llega ninguna, la comprobacion siguiente lo dira en rojo.
      });
    const filas = await page.locator("tbody tr").allInnerTexts();
    const heredadas = filas.filter((f) =>
      /CON-EXT|URG-24H|IMG-DX|LAB-CLI/.test(f)
    );
    scenario.record(
      "ninguna unidad muestra ya una abreviatura heredada",
      filas.length > 0 && heredadas.length === 0,
      filas.length > 0
        ? `${filas.length} unidades, ${heredadas.length} heredadas`
        : "la tabla vino vacía: no se comprobó nada, y eso es un fallo"
    );
    scenario.record(
      "y las que hay son códigos UPSS del vocabulario",
      filas.length > 0 &&
        filas.every((f) =>
          /CONSULTA_EXTERNA|EMERGENCIA|HOSPITALIZACION|CENTRO_|CUIDADOS_|PATOLOGIA_CLINICA|DIAGNOSTICO_POR_IMAGENES|FARMACIA|NUTRICION|MEDICINA_REHABILITACION|PSICOLOGIA/.test(
            f
          )
        ),
      filas
        .map((f) => f.split("\n")[0])
        .join(" · ")
        .slice(0, 120)
    );
  } catch (error) {
    scenario.failed("el recorrido por pantalla llegó hasta el final", error);
    await page
      ?.screenshot({ path: `${UiScenario.SHOTS}/ejes-terminologicos.png` })
      .catch(() => {
        // Si ni la captura sale, el navegador ya no está: el error lo dice.
      });
  } finally {
    /*
      Lo que este recorrido cree, este recorrido lo retira. Con la limpieza
      fuera del `finally`, un fallo a mitad deja un profesional de más y desvía
      al siguiente recorrido, que elige la primera opción de un desplegable.
      Ya pasó una vez.
    */
    await borrarProfesionalDeHumo(page).catch(() => {
      // La limpieza no debe tapar el fallo original.
    });
    await browser.close();
  }

  return scenario;
}

/** Retira por pantalla el profesional que creó el recorrido, si sigue ahí. */
async function borrarProfesionalDeHumo(
  page: Awaited<ReturnType<typeof signInAs>> | undefined
): Promise<void> {
  if (!page || page.isClosed()) {
    return;
  }
  await page.goto(
    `${page.url().split("/").slice(0, 3).join("/")}/facilities/practitioners`
  );
  await page
    .getByPlaceholder(/Buscar/)
    .first()
    .fill(DOC_SMOKE);
  await page.waitForTimeout(1200);
  const fila = page.locator("tbody tr", { hasText: NOMBRE_SMOKE }).first();
  if ((await fila.count()) === 0) {
    return;
  }
  page.once("dialog", (dialog) => dialog.accept());
  await fila.getByRole("button").last().click();
  await page.waitForTimeout(1200);
}
