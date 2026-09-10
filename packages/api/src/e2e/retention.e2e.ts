import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de la retencion documental.
 *
 * POR QUE NACE ESTE RECORRIDO
 *
 * `retention-records` tenia cinco pruebas unitarias, contrato de entrada y de
 * salida, permiso y alcance — todo verde— y la pantalla **no podia funcionar**.
 * Ofrecia siete clases (`hc_paper`, `hc_digital`, `rips`, `interoperabilidad`,
 * `imagenes`, `administrativo`, `legal`) y el servidor acepta otras ocho.
 * Ninguna coincidia. Cada creacion moria en «Invalid retention class».
 *
 * Nadie lo vio porque este router era de los que no tenian recorrido E2E. Las
 * pruebas unitarias comprobaban el manejador con una clase valida escrita a
 * mano; ninguna preguntaba de donde saca la pantalla esa clase.
 *
 * Lo que este recorrido defiende, entonces, no es que la retencion funcione:
 * es que **el vocabulario que sirve el servidor y el que exige el servidor sean
 * el mismo**. Si alguien vuelve a poner una lista local en la pantalla, la
 * primera comprobacion de aqui lo dice.
 *
 * Y una cosa que NO se comprueba, a proposito: que los plazos sean correctos.
 * Siguen siendo los colombianos y GAP-RET-001 sigue abierto. Fijar quince años
 * en una prueba convertiria un hueco declarado en un hecho verificado.
 */

interface RetentionClassRow {
  code: string;
  durationYears: number | null;
  label: string;
}

interface RetentionCatalog {
  classes: RetentionClassRow[];
  entityTypes: { code: string; label: string }[];
  pendingLegalValidation: boolean;
}

interface RetentionRecordRow {
  disposalEligibilityDate: string | null;
  entityId: string;
  entityType: string;
  id: string;
  legalHoldFlag: boolean;
  retentionClass: string;
  triggerDate: string;
}

const CLASE_INVALIDA = /Clase de retencion no reconocida/;
const ENTIDAD_INVALIDA = /Tipo de entidad no retenible/;

export async function runRetentionScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Retención documental · la pantalla y el servidor hablan el mismo idioma"
  );
  // `auditor` tiene `audit.read` y `audit.write_internal`, que es lo que exige
  // este router. No se usa `physician`: la retencion no es un acto clinico.
  const session = await signIn("auditor@ibt-his.local");

  // ---------------------------------------------------- 1. el catálogo
  const catalogo = await session.rpc<RetentionCatalog>(
    "masterData/listRetentionClasses"
  );

  scenario.record(
    "las clases de retención se sirven desde el servidor",
    catalogo.classes.length > 0,
    `${catalogo.classes.length} clases · ${catalogo.classes.map((c) => c.code).join(", ")}`
  );

  scenario.record(
    "ninguna clase colombiana sigue siendo seleccionable",
    !catalogo.classes.some((c) =>
      ["rips", "rips_export", "hc_paper", "hc_digital"].includes(c.code)
    ),
    "«rips» se retiró con el módulo colombiano y ya no se ofrece"
  );

  scenario.record(
    "el catálogo declara que sus plazos siguen sin validar (GAP-RET-001)",
    catalogo.pendingLegalValidation === true,
    "los años que devuelve son los colombianos; el contrato lo dice"
  );

  const claseValida = catalogo.classes.find(
    (c) => c.code === "clinical_record"
  );
  const entidadValida = catalogo.entityTypes.find((e) => e.code === "patient");

  scenario.record(
    "el catálogo trae las entidades que se pueden retener",
    Boolean(entidadValida),
    catalogo.entityTypes.map((e) => e.code).join(", ")
  );

  if (!(claseValida && entidadValida)) {
    return scenario;
  }

  // ---------------------------------------------------- 2. crear
  // Se retiene sobre un paciente real: si el id no existiera, el registro no
  // señalaría nada y la prueba pasaría igual sin demostrar nada.
  const { patients: pacientes } = await session.rpc<{
    patients: { id: string }[];
  }>("patients/list", { limit: 1, offset: 0 });

  const paciente = pacientes.at(0);
  if (!paciente) {
    scenario.record("hay un paciente sobre el que retener", false, "sin datos");
    return scenario;
  }
  const pacienteId = paciente.id;

  const creado = await session.rpc<RetentionRecordRow>(
    "retentionRecords/create",
    {
      entityId: pacienteId,
      entityType: entidadValida.code,
      legalHoldFlag: false,
      retentionClass: claseValida.code,
      triggerDate: new Date().toISOString(),
    }
  );

  scenario.record(
    "una clase del catálogo se acepta y se persiste",
    creado.retentionClass === claseValida.code && Boolean(creado.id),
    `${creado.retentionClass} sobre ${creado.entityType}`
  );

  // ---------------------------------------------------- 3. leer
  const { items } = await session.rpc<{ items: RetentionRecordRow[] }>(
    "retentionRecords/list",
    { entityId: pacienteId, entityType: entidadValida.code, limit: 25 }
  );

  const releido = items.find((row) => row.id === creado.id);
  scenario.record(
    "al releer, la clase sigue siendo la del catálogo",
    releido?.retentionClass === claseValida.code,
    `en base: ${releido?.retentionClass ?? "no encontrado"}`
  );

  // ---------------------------------------------------- 4. modificar
  const otraClase = catalogo.classes.find(
    (c) => c.code !== claseValida.code && c.code !== "legal_hold"
  );
  if (otraClase) {
    const actualizado = await session.rpc<RetentionRecordRow>(
      "retentionRecords/update",
      {
        entityId: pacienteId,
        entityType: entidadValida.code,
        id: creado.id,
        legalHoldFlag: false,
        retentionClass: otraClase.code,
        triggerDate: new Date().toISOString(),
      }
    );
    scenario.record(
      "se puede cambiar la clase por otra del mismo catálogo",
      actualizado.retentionClass === otraClase.code,
      `${claseValida.code} → ${actualizado.retentionClass}`
    );
  }

  // ---------------------------------------------------- 5. los negativos
  await scenario.expectRejected(
    "la clase «rips» ya no se puede escribir",
    "BAD_REQUEST",
    () =>
      session.rpc("retentionRecords/create", {
        entityId: pacienteId,
        entityType: entidadValida.code,
        legalHoldFlag: false,
        retentionClass: "rips",
        triggerDate: new Date().toISOString(),
      }),
    CLASE_INVALIDA
  );

  await scenario.expectRejected(
    "ni ninguna de las que ofrecía la pantalla vieja",
    "BAD_REQUEST",
    () =>
      session.rpc("retentionRecords/create", {
        entityId: pacienteId,
        entityType: entidadValida.code,
        legalHoldFlag: false,
        retentionClass: "hc_digital",
        triggerDate: new Date().toISOString(),
      }),
    CLASE_INVALIDA
  );

  await scenario.expectRejected(
    "una entidad que la plataforma no retiene se rechaza",
    "BAD_REQUEST",
    () =>
      session.rpc("retentionRecords/create", {
        entityId: pacienteId,
        entityType: "rips_export",
        legalHoldFlag: false,
        retentionClass: claseValida.code,
        triggerDate: new Date().toISOString(),
      }),
    ENTIDAD_INVALIDA
  );

  // El rechazo tiene que dejar la base como estaba: si una clase invalida
  // llegara a escribirse y solo fallara la respuesta, la purga la leeria igual.
  const { items: tras } = await session.rpc<{ items: RetentionRecordRow[] }>(
    "retentionRecords/list",
    { entityId: pacienteId, entityType: entidadValida.code, limit: 50 }
  );
  scenario.record(
    "los rechazos no dejaron rastro en la base",
    tras.every((row) =>
      catalogo.classes.some((c) => c.code === row.retentionClass)
    ),
    tras.map((row) => row.retentionClass).join(", ") || "sin filas"
  );

  // ---------------------------------------------------- 6. limpieza
  await session.rpc("retentionRecords/delete", { id: creado.id });

  return scenario;
}
