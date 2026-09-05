import { runAllergyCheckScenario } from "./allergy-check.e2e";
import type { Scenario } from "./client";
import { runInteractionCheckScenario } from "./interaction-check.e2e";

/**
 * Ejecuta los recorridos E2E contra la pila local levantada.
 *
 *     bun run dev          # en otra terminal
 *     cd packages/api && bun run e2e
 *
 * Sale con código distinto de cero si algo falla, para que sirva de puerta y no
 * solo de informe que alguien tiene que leer con atención.
 */

const scenarios: (() => Promise<Scenario>)[] = [
  runAllergyCheckScenario,
  runInteractionCheckScenario,
];

let failures = 0;
let checks = 0;

for (const run of scenarios) {
  let scenario: Scenario;
  try {
    scenario = await run();
  } catch (error) {
    console.error(
      `\nEl recorrido no pudo completarse: ${(error as Error).message}`
    );
    process.exit(1);
  }

  console.log(
    `\n${scenario.name}: ${scenario.total - scenario.failures}/${scenario.total}`
  );
  failures += scenario.failures;
  checks += scenario.total;
}

console.log(
  failures === 0
    ? `\nTodo verde: ${checks} comprobaciones.`
    : `\n${failures} de ${checks} comprobaciones fallaron.`
);

process.exit(failures === 0 ? 0 : 1);
