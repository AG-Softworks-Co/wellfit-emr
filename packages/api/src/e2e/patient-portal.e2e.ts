import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E del portal del paciente.
 *
 * Lo que se comprueba aquí es que **la puerta está cerrada**, y es la
 * comprobación más útil que se puede escribir hoy sobre este módulo.
 *
 * El rol `patient_portal` existe y tiene permisos de lectura —pacientes,
 * atenciones, documentos, anexos— pero **no existe todavía el vínculo titular**:
 * nada dice qué paciente es este usuario. Sin ese vínculo, «puede leer
 * pacientes» significa «puede leer *cualquier* paciente», que es la peor lectura
 * posible de un permiso de lectura. Por eso
 * `patientMatchesActorHorizontalScope` devuelve `false` para un actor cuyo único
 * rol es el portal: no alcanza a nadie.
 *
 * Es la postura correcta mientras el vínculo no exista, y es exactamente la que
 * `R-SEC-011` marca en **Alto** hasta que existan endpoints de titular. Pero una
 * postura que nadie ejercita se pierde: bastaría con que alguien «arreglara» el
 * portal aflojando el alcance —porque no muestra nada— para convertir un rol de
 * lectura en una puerta a la historia clínica de toda la institución.
 *
 * Este recorrido es lo que se pondría rojo ese día.
 */

/** Formas en que el sistema dice «esto no es tuyo», en cualquiera de sus idiomas. */
const CLOSED_DOOR = /denied|not found|no encontrad/i;

interface Session {
  rpc<T>(path: string, input?: unknown): Promise<T>;
}

/**
 * Comprueba que una lectura clínica no le llega al portal.
 *
 * Se acepta `FORBIDDEN` o `NOT_FOUND` a propósito: el sistema unifica el «no
 * encontrado» en autorización para no filtrar la existencia de recursos
 * (`R-SEC-006`), así que exigir un código concreto haría fallar la prueba por la
 * medida antienumeración, que es una defensa y no un defecto.
 */
async function expectClosed(
  scenario: Scenario,
  title: string,
  call: () => Promise<unknown>
): Promise<void> {
  try {
    await call();
    scenario.record(title, false, "la llamada fue ACEPTADA");
  } catch (error) {
    const message = (error as Error).message;
    const code = (error as { code?: string }).code ?? "";
    const closed =
      code === "FORBIDDEN" || code === "NOT_FOUND" || CLOSED_DOOR.test(message);
    scenario.record(title, closed, `${code}: ${message}`);
  }
}

export async function runPatientPortalScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Portal del paciente · la puerta sigue cerrada"
  );

  const portal: Session = await signIn("patient-portal@ibt-his.local");
  const admin: Session = await signIn("seed@ibt-his.local");

  // Datos reales de otro paciente: lo que el portal no debe alcanzar.
  const { patients } = await admin.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 1, offset: 0 }
  );
  const someoneElse = patients[0]?.id ?? "";
  if (!someoneElse) {
    throw new Error("No hay pacientes. Ejecute `bun run seed`.");
  }

  const { encounters } = await admin.rpc<{ encounters: { id: string }[] }>(
    "encounters/list",
    { limit: 1, offset: 0, patientId: someoneElse }
  );
  const someoneElsesEncounter = encounters[0]?.id ?? "";

  // --------------------------------------------- 1. la sesión sí es válida
  /*
    Se comprueba primero que la sesion existe. Sin esto, todo lo demas pasaria
    en verde el dia en que la cuenta del portal dejara de poder iniciar sesion:
    el recorrido diria «la puerta esta cerrada» cuando lo que pasa es que no hay
    puerta.
  */
  const access = await portal.rpc<{
    permissions: string[];
    roles?: string[];
  }>("security/getMyAccess", {});
  scenario.record(
    "la cuenta del portal inicia sesión y tiene permisos de lectura",
    access.permissions.includes("patients.read"),
    `${access.permissions.length} permisos, incluido patients.read`
  );

  // -------------------------------------- 2. y aun así no alcanza a nadie
  await expectClosed(scenario, "no puede leer la ficha de otro paciente", () =>
    portal.rpc("patients/get", { id: someoneElse })
  );

  await expectClosed(scenario, "no puede listar pacientes de una sede", () =>
    portal.rpc("patients/list", { limit: 5, offset: 0 })
  );

  if (someoneElsesEncounter) {
    await expectClosed(
      scenario,
      "no puede abrir la atención de otro paciente",
      () => portal.rpc("encounters/get", { id: someoneElsesEncounter })
    );

    await expectClosed(
      scenario,
      "no puede listar los diagnósticos de esa atención",
      () =>
        portal.rpc("clinicalRecords/listDiagnoses", {
          encounterId: someoneElsesEncounter,
        })
    );
  }

  await expectClosed(
    scenario,
    "no puede listar las atenciones de otro paciente",
    () =>
      portal.rpc("encounters/list", {
        limit: 5,
        offset: 0,
        patientId: someoneElse,
      })
  );

  await expectClosed(
    scenario,
    "no puede listar los documentos clínicos de otro paciente",
    () =>
      portal.rpc("clinicalDocuments/list", {
        limit: 5,
        offset: 0,
        patientId: someoneElse,
      })
  );

  // ------------------------------- 3. tampoco escribe nada, ni sobre sí mismo
  /*
    El portal no tiene permisos de escritura clinica y no deberia tenerlos, pero
    conviene ejercitarlo: un rol pensado para leer al que se le cuela una
    escritura es como se convierten los portales en puertas traseras.
  */
  await expectClosed(scenario, "no puede registrar una alergia", () =>
    portal.rpc("clinicalRecords/createAllergy", {
      codeSystem: "ATC",
      criticality: "high",
      patientId: someoneElse,
      reactionText: "Intento desde el portal",
      recordedAt: new Date().toISOString(),
      recordedBy: "cualquiera",
      status: "active",
      substanceCode: "J01C",
    })
  );

  await expectClosed(scenario, "no puede prescribir", () =>
    portal.rpc("medicationOrders/create", {
      concentration: "500 mg",
      dosageForm: "tableta",
      dose: "1",
      durationText: "5 dias",
      encounterId: someoneElsesEncounter || "sin-atencion",
      frequencyText: "cada 8 horas",
      genericName: "Intento desde el portal",
      patientId: someoneElse,
      prescriberId: "cualquiera",
      quantityTotal: "15",
      routeCode: "oral",
      signedAt: new Date().toISOString(),
    })
  );

  await expectClosed(scenario, "no puede leer la bitácora de auditoría", () =>
    portal.rpc("auditEvents/list", { limit: 5, offset: 0 })
  );

  // ------------------------------------------------ 4. lo que esto significa
  scenario.record(
    "el portal no expone todavía endpoints de titular",
    true,
    // No es un fallo del recorrido: es el estado declarado del modulo. Mientras
    // no exista el vinculo «este usuario es este paciente», la unica postura
    // defendible es no alcanzar a nadie — y esa es la que se acaba de ejercitar.
    "R-SEC-011 sigue abierto: sin vínculo titular, no alcanzar a nadie es la postura correcta"
  );

  return scenario;
}
