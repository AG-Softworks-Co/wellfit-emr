import { runAccessBoundariesScenario } from "./access-boundaries.e2e";
import { runAdmissionAndPractitionerScenario } from "./admission-and-practitioner.e2e";
import { runAgendaAdvancedScenario } from "./agenda-advanced.e2e";
import { runAgendaDayBoardScenario } from "./agenda-day-board.e2e";
import { runAgendaDayConsoleScenario } from "./agenda-day-console.e2e";
import { runAgendaHolidaysRecurringScenario } from "./agenda-holidays-recurring.e2e";
import { runAgendaScopeScenario } from "./agenda-scope.e2e";
import { runAgendaSlotsScenario } from "./agenda-slots.e2e";
import { runAllergyCheckScenario } from "./allergy-check.e2e";
import { runAllergyRecodingScenario } from "./allergy-recoding.e2e";
import { runAppointmentBoundaryScenario } from "./appointment-boundary.e2e";
import { runBillingLinkScenario } from "./billing-link.e2e";
import { runCareHandoffScenario } from "./care-handoff.e2e";
import { runCensusBedsScenario } from "./census-beds.e2e";
import type { Scenario } from "./client";
import { runClinicalJourneyScenario } from "./clinical-journey.e2e";
import { runEmergencyTriageScenario } from "./emergency-triage.e2e";
import { runEncounterTransferScenario } from "./encounter-transfer.e2e";
import { runInteractionCheckScenario } from "./interaction-check.e2e";
import { runMaxDoseCheckScenario } from "./max-dose-check.e2e";
import { runMedicationDispenseScenario } from "./medication-dispense.e2e";
import { runOwnWorkScopeScenario } from "./own-work-scope.e2e";
import { runPatientPortalScenario } from "./patient-portal.e2e";
import { runPatientRegistrationScenario } from "./patient-registration.e2e";
import { runPeruCatalogsScenario } from "./peru-catalogs.e2e";
import { runFlujosSecundariosScenario } from "./flujos-secundarios.e2e";
import { runObservacionesScenario } from "./observaciones.e2e";
import { runRetentionScenario } from "./retention.e2e";
import { runRolesClinicosScenario } from "./roles-clinicos.e2e";
import { runTerminologyAxesScenario } from "./terminology-axes.e2e";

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
  // El recorrido completo va primero: si la admision esta rota, saberlo antes
  // de pasar veinte comprobaciones de detalle ahorra leer el informe entero.
  runClinicalJourneyScenario,
  // Las invariantes del modelo, en el orden en que estan numeradas.
  runAppointmentBoundaryScenario,
  runEncounterTransferScenario,
  runMedicationDispenseScenario,
  runAdmissionAndPractitionerScenario,
  runBillingLinkScenario,
  // Las barreras al prescribir.
  runAgendaSlotsScenario,
  runAgendaAdvancedScenario,
  runAgendaHolidaysRecurringScenario,
  runAgendaDayBoardScenario,
  runAgendaDayConsoleScenario,
  runPatientRegistrationScenario,
  runAgendaScopeScenario,
  runOwnWorkScopeScenario,
  runCensusBedsScenario,
  runCareHandoffScenario,
  runAllergyCheckScenario,
  runAllergyRecodingScenario,
  runEmergencyTriageScenario,
  runInteractionCheckScenario,
  runMaxDoseCheckScenario,
  // Los limites de acceso van al final: no dependen de nada y ensucian menos.
  runAccessBoundariesScenario,
  runPatientPortalScenario,
  // Los padrones peruanos: que existan, que sean los oficiales, y que no se
  // pueda escribir un codigo de otro pais.
  runPeruCatalogsScenario,
  runFlujosSecundariosScenario,
  runObservacionesScenario,
  runRetentionScenario,
  runRolesClinicosScenario,
  runTerminologyAxesScenario,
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
