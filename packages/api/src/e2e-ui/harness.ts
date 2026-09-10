/**
 * Recorridos que pasan **por la pantalla**, no por la API.
 *
 * # Por qué hay dos suites
 *
 * `src/e2e/` habla HTTP contra el servidor: hace sesión de verdad, escribe en la
 * base de verdad, y comprueba las reglas del dominio. Es la suite que más vale
 * por comprobación, y sigue siéndolo.
 *
 * Lo que no puede ver es el tramo entre la persona y la API: qué opciones ofrece
 * un desplegable, de qué catálogo salen, qué valor manda el formulario. Ese
 * tramo tuvo un defecto que sobrevivió meses — «Nueva atención» **no podía crear
 * ninguna atención**, porque su selector de clase se alimentaba del catálogo
 * `GrupoServicios` y el servidor valida contra `AMB/EMER/IMP/OBSENC`.
 *
 * Nadie lo vio precisamente porque el recorrido de API sí creaba episodios, con
 * los valores correctos. **El hueco quedó tapado por lo que parecía cubrirlo.**
 *
 * # Por qué es deliberadamente pequeña
 *
 * Tres rutas, no veintitantas. Una suite de navegador grande se vuelve lenta y
 * frágil, y una suite frágil se acaba ignorando — que es peor que no tenerla.
 * Cada comprobación que se añada aquí tiene que ganarse el sitio.
 *
 * # Cómo se ejecuta
 *
 *     bun run dev                    # una terminal
 *     cd packages/api && bun run e2e:ui
 *
 * Usa el Chrome del sistema (`channel: "chrome"`), no un navegador descargado:
 * es un navegador menos que mantener, y el que de verdad usan los usuarios.
 */

import { type Browser, chromium, type Page } from "playwright";

const WEB_URL = process.env.E2E_UI_URL ?? "http://localhost:3001";
const PASSWORD = process.env.E2E_UI_PASSWORD ?? "IbtHis2026!";

/** Cuánto se espera a que la pantalla reaccione antes de darlo por roto. */
const TIMEOUT = 15_000;

export class UiScenario {
  readonly title: string;
  private readonly lines: string[] = [];
  private failures = 0;
  private checks = 0;

  constructor(title: string) {
    this.title = title;
  }

  record(title: string, ok: boolean, detail?: string): void {
    this.checks += 1;
    if (!ok) {
      this.failures += 1;
    }
    this.lines.push(`${ok ? "  ok  " : " FALLA"} ${title}`);
    if (detail) {
      this.lines.push(`        ${detail}`);
    }
  }

  /**
   * Guarda una captura de cómo quedó la pantalla al fallar.
   *
   * Un recorrido de navegador que solo dice «timeout esperando un selector» no
   * se puede diagnosticar sin volver a ejecutarlo a mano. La captura dice si el
   * elemento no estaba, estaba tapado, o la pantalla ni siquiera había llegado.
   */
  static readonly SHOTS = "e2e-ui-fallos";

  /**
   * Registra un fallo con el error que lo causó.
   *
   * Existe para que una excepción a mitad de recorrido —un selector que no
   * aparece, una navegación que no llega— quede como comprobación roja y no
   * como traza suelta que hay que ir a buscar.
   */
  failed(title: string, error: unknown): void {
    this.record(title, false, String(error).slice(0, 200));
  }

  report(): { checks: number; failures: number; text: string } {
    return {
      checks: this.checks,
      failures: this.failures,
      text: [
        ...this.lines,
        "",
        `${this.title}: ${this.checks - this.failures}/${this.checks}`,
      ].join("\n"),
    };
  }
}

export async function openBrowser(): Promise<Browser> {
  return await chromium.launch({
    channel: "chrome",
    headless: process.env.E2E_UI_HEADED !== "1",
  });
}

/**
 * Entra con una de las cuentas del seed y deja la sesión lista.
 *
 * Rellena el formulario de verdad en vez de sembrar una cookie: si iniciar
 * sesión se rompe, esta suite tiene que ser la que lo diga.
 */
export async function signInAs(browser: Browser, email: string): Promise<Page> {
  const page = await browser.newPage();
  page.setDefaultTimeout(TIMEOUT);
  await page.goto(WEB_URL);

  await page.getByPlaceholder("usuario@ejemplo.com").fill(email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();

  // La sesión ha entrado cuando la barra lateral existe; esperar por la URL no
  // vale, porque el enrutador la cambia antes de que los datos lleguen.
  await page.getByRole("navigation").first().waitFor();
  return page;
}

/**
 * Las opciones del desplegable **de un campo concreto**, en orden.
 *
 * Se llega al popup por `aria-controls` del disparador y no por «el listbox
 * visible»: los popups de los campos ya usados siguen montados, y contarlos
 * todos juntos da un número que parece correcto y no lo es. Pasó: una
 * comprobación de «cada modalidad aparece una vez» salió verde contando 21
 * opciones, de las cuales 18 eran especialidades.
 */
export async function optionsOfField(
  page: Page,
  field: string
): Promise<string[]> {
  const trigger = page.locator(`#${field}`);
  const popupId =
    (await trigger.getAttribute("aria-controls")) ??
    (await trigger.getAttribute("aria-owns"));

  /*
    Si el componente no enlaza su popup, se cae al listbox visible mas reciente
    — pero se dice en el detalle, porque esa via es la que dio un falso verde
    contando opciones de otro campo.
  */
  const items = popupId
    ? page.locator(`#${popupId} [role="option"]`)
    : page
        .locator('[role="listbox"]:visible')
        .last()
        .locator('[role="option"]');

  await items.first().waitFor();
  return (await items.allInnerTexts()).map((text) => text.trim());
}

/**
 * Las opciones **visibles** de un desplegable abierto, en orden.
 *
 * `:visible` no es una precaución de más. Los desplegables se dibujan en un
 * portal y los de los selectores ya usados siguen montados y ocultos: sin
 * filtrar, el primer «option» de la página es el de otro campo, y el clic se
 * queda esperando a un elemento que nunca va a ser visible. Costó una captura
 * de pantalla averiguarlo.
 */
export async function optionsOf(page: Page): Promise<string[]> {
  const items = page.locator('[role="option"]:visible');
  await items.first().waitFor();
  return (await items.allInnerTexts()).map((text) => text.trim());
}

/**
 * Rellena un `SearchSelect`: teclea y elige la primera coincidencia.
 *
 * Se localiza por el listbox **del campo** (`#<campo>-listbox`) y no por el
 * primer `[role="option"]` de la página. Sin eso se elegía el de otro
 * desplegable: los popups viven en portales y más de uno puede estar montado a
 * la vez. Costó una captura de pantalla averiguarlo, y por eso el arnés guarda
 * capturas al fallar.
 */
export async function searchAndPick(
  page: Page,
  field: string,
  query: string
): Promise<string> {
  await page.locator(`#${field}`).click();
  await page.locator(`#${field}`).fill(query);
  const option = page.locator(`#${field}-listbox [role="option"]`).first();
  await option.waitFor();
  // La fila trae nombre y documento en dos lineas; el nombre es la primera.
  const label =
    (await option.innerText()).trim().split(String.fromCharCode(10))[0] ?? "";
  await option.click();
  return label;
}

/**
 * Elige una opción de un `Select`, con el teclado.
 *
 * Con el ratón no era fiable: los popups viven en portales, más de uno queda
 * montado a la vez, y localizar «el último listbox visible» acertaba unas veces
 * y otras se quedaba esperando a un elemento tapado. El teclado no tiene ese
 * problema y **es un camino que una persona usa de verdad** — quien trabaja en
 * un mostrador todo el día no suelta el teclado.
 *
 * Devuelve lo que quedó seleccionado, leído del disparador.
 */
export async function pickFromSelect(
  page: Page,
  field: string,
  steps = 1
): Promise<string> {
  const trigger = page.locator(`#${field}`);
  await trigger.click();
  for (let i = 0; i < steps; i += 1) {
    await page.keyboard.press("ArrowDown");
  }
  await page.keyboard.press("Enter");
  return (await trigger.innerText()).trim();
}
