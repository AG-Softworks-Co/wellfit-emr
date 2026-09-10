/**
 * Corredor de los recorridos por pantalla.
 *
 *     bun run dev                    # una terminal
 *     cd packages/api && bun run e2e:ui
 *
 * `E2E_UI_HEADED=1` abre el navegador a la vista, que es la única forma cómoda
 * de averiguar por qué un selector no encuentra lo que espera.
 */

import { runAgendarCitaScreen } from "./agendar-cita.ui";
import { runEjesTerminologicosScreen } from "./ejes-terminologicos.ui";
import { runNuevaAtencionRegression } from "./nueva-atencion.ui";

/*
  La regresion de «Nueva atencion» va primera a proposito: es un fallo
  demostrado convertido en prueba, y eso vale mas que tres hipoteticos.
*/
const SCENARIOS = [
  runNuevaAtencionRegression,
  runAgendarCitaScreen,
  runEjesTerminologicosScreen,
];

let checks = 0;
let failures = 0;

for (const scenario of SCENARIOS) {
  const result = (await scenario()).report();
  process.stdout.write(`${result.text}\n\n`);
  checks += result.checks;
  failures += result.failures;
}

process.stdout.write(
  failures === 0
    ? `Todo verde por pantalla: ${checks} comprobaciones.\n`
    : `${failures} de ${checks} comprobaciones de pantalla fallaron.\n`
);

process.exit(failures === 0 ? 0 : 1);
