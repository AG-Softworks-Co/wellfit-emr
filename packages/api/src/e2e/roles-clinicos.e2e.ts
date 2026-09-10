import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Abre una atención propia en vez de buscar una abierta.
 *
 * `findOpenEncounter` sirve mientras la base tenga episodios sin cerrar, y la
 * suite completa los cierra: `clinical-journey` da de alta a su paciente. Un
 * recorrido que depende de lo que dejo otro no falla por lo que prueba, falla
 * por el orden en que se ejecuto.
 */
async function abrirAtencionPropia(
  session: {
    rpc<T>(path: string, input?: unknown): Promise<T>;
  },
  motivo: string
): Promise<{ id: string; patientId: string }> {
  const { patients } = await session.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 1, offset: 0 }
  );
  const paciente = patients.at(0);
  if (!paciente) {
    throw new Error("No hay pacientes en la base local.");
  }
  const { sites } = await session.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites.at(0)?.id;
  const { serviceUnits } = await session.rpc<{
    serviceUnits: { id: string; siteId: string }[];
  }>("facilities/listServiceUnits", { limit: 20, offset: 0 });
  const serviceUnitId = serviceUnits.find((u) => u.siteId === siteId)?.id;

  return await session.rpc<{ id: string; patientId: string }>(
    "encounters/create",
    {
      encounterClass: "AMB",
      patientId: paciente.id,
      reasonForVisit: motivo,
      serviceUnitId,
      siteId,
      startedAt: new Date().toISOString(),
    }
  );
}

/**
 * Recorrido E2E de los cuatro roles que cerraron GAP-ROL-001.
 *
 * POR QUE HACE FALTA
 *
 * `psychology`, `nutrition`, `laboratory` e `imaging` existian en
 * `clinical_role`, tenian sus permisos en `role_permission` y **no los ejercia
 * nadie**: ningun usuario estaba asignado a ellos. La cadena rol → permiso →
 * endpoint → autorizacion estaba completa en codigo y se cortaba justo antes de
 * llegar a una peticion real.
 *
 * Un permiso que nunca se ejerce es una fila en una tabla, no una barrera. La
 * unica prueba de que una psicologa no puede prescribir era un test de la
 * matriz en memoria; nadie habia comprobado que la API la rechaza.
 *
 * LO QUE ESTE RECORRIDO DEFIENDE, Y LO QUE NO
 *
 * Defiende que el reparto de permisos que hoy existe se aplica de verdad sobre
 * HTTP. NO defiende que ese reparto sea el correcto: **ROLE-GAP-003 sigue
 * abierto** y el limite exacto entre una psicologa y un medico lo tiene que
 * firmar un responsable clinico. Si mañana esa firma amplia o recorta lo que
 * puede hacer psicologia, estas comprobaciones cambian con ella — y es bueno
 * que fallen ruidosamente cuando eso pase.
 *
 * La linea que NO se mueve sin decision explicita es la receta.
 *
 * LO QUE ESTE RECORRIDO DESCUBRIO, Y QUE NO SE ARREGLA AQUI
 *
 * Los cuatro roles tienen `clinical_records.write` en su matriz, y **hoy no
 * pueden escribir nada**. No es un permiso mal concedido: es que
 * `encounterScopedProcedure` deriva la accion del permiso —«write»— y
 * `requireEncounterAccess` exige entonces ADEMAS `patients.write` y
 * `encounters.write`. Escribir una observacion clinica acaba pidiendo permiso
 * para editar la ficha demografica del paciente, que es otra cosa.
 *
 * Concederles `patients.write` para que el recorrido pase seria inventar una
 * decision de permisos que le corresponde a ROLE-GAP-003. Asi que el recorrido
 * comprueba lo que de verdad ocurre y lo deja escrito: leen, no escriben, y no
 * prescriben. El dia que la firma clinica llegue, este fichero es donde se ve
 * que cambia.
 */

/** Una receta cualquiera: lo que importa es quién la manda, no qué dice. */
function recetaDePrueba(
  encounter: { id: string; patientId: string },
  prescriberId: string
) {
  return {
    concentration: "500 mg",
    dosageForm: "TABLETA",
    dose: "1",
    durationText: "3 dias",
    encounterId: encounter.id,
    frequencyText: "cada 8 horas",
    genericName: "Paracetamol",
    patientId: encounter.patientId,
    prescriberId,
    quantityTotal: "9",
    routeCode: "ORAL",
    signedAt: new Date().toISOString(),
  };
}

export async function runRolesClinicosScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Roles clínicos · quien documenta no siempre prescribe"
  );

  const physician = await signIn("physician@ibt-his.local");
  const psicologia = await signIn("psychology@ibt-his.local");
  const nutricion = await signIn("nutrition@ibt-his.local");
  const laboratorio = await signIn("laboratory@ibt-his.local");
  const imagenes = await signIn("imaging@ibt-his.local");

  scenario.record(
    "las cuatro cuentas de rol existen y pueden iniciar sesión",
    true,
    "psychology · nutrition · laboratory · imaging"
  );

  const encounter = await abrirAtencionPropia(
    physician,
    "Recorrido E2E: roles clínicos"
  );

  const { practitioners } = await physician.rpc<{
    practitioners: { id: string }[];
  }>("facilities/listPractitioners", { limit: 1, offset: 0 });
  const prescriberId = practitioners.at(0)?.id ?? "";

  // ─────────────────────────── POSITIVOS ───────────────────────────
  // Cada rol hace lo que su matriz declara. Si algo de esto falla, el permiso
  // esta concedido en la tabla y no llega al endpoint.

  const pacientePsico = await psicologia.rpc<{ id: string }>("patients/get", {
    id: encounter.patientId,
  });
  scenario.record(
    "psicología lee la ficha del paciente que atiende",
    pacientePsico.id === encounter.patientId,
    "patients.read"
  );

  const obsPsico = await psicologia.rpc<unknown[]>(
    "clinicalRecords/listObservations",
    { encounterId: encounter.id, sortDirection: "desc" }
  );
  scenario.record(
    "psicología lee el registro clínico del episodio",
    Array.isArray(obsPsico),
    `clinical_records.read · ${obsPsico.length} observaciones`
  );

  const dxNutri = await nutricion.rpc<unknown[]>(
    "clinicalRecords/listDiagnoses",
    { encounterId: encounter.id }
  );
  scenario.record(
    "nutrición lee los diagnósticos del episodio que atiende",
    Array.isArray(dxNutri),
    "clinical_records.read"
  );

  const obsLab = await laboratorio.rpc<unknown[]>(
    "clinicalRecords/listObservations",
    { encounterId: encounter.id, sortDirection: "desc" }
  );
  scenario.record(
    "laboratorio consulta los resultados del episodio",
    Array.isArray(obsLab),
    "clinical_records.read sin encounters.write"
  );

  const dxImagen = await imagenes.rpc<unknown[]>(
    "clinicalRecords/listDiagnoses",
    { encounterId: encounter.id }
  );
  scenario.record(
    "imagenología lee el contexto clínico de la solicitud",
    Array.isArray(dxImagen),
    "clinical_records.read"
  );

  /*
    Y aqui esta el hallazgo, escrito como comprobacion para que no se olvide.

    Los cuatro tienen `clinical_records.write` y ninguno puede escribir: el
    guardian de alcance del episodio exige tambien `patients.write`. Se deja
    como comprobacion POSITIVA del rechazo —no como fallo— porque el estado
    correcto hoy es este, y quien lo cambie tiene que cambiarlo a proposito.
  */
  await scenario.expectRejected(
    "psicología aún NO escribe: `clinical_records.write` pide `patients.write` (ROLE-GAP-003)",
    "FORBIDDEN",
    () =>
      psicologia.rpc("clinicalRecords/createObservation", {
        encounterId: encounter.id,
        observationType: "PUNTAJE_PHQ9",
        observedAt: new Date().toISOString(),
        patientId: encounter.patientId,
        status: "final",
        valueNum: 12,
      })
  );

  // ─────────────────────────── LA RECETA ───────────────────────────
  // Es la comprobacion por la que existe todo lo demas. Hasta que
  // `prescriptions.write` se separo de `clinical_records.write`, cualquiera de
  // estos cuatro roles habria podido prescribir por el simple hecho de poder
  // escribir en el expediente.

  await scenario.expectRejected(
    "psicología NO puede prescribir",
    "FORBIDDEN",
    () =>
      psicologia.rpc(
        "medicationOrders/create",
        recetaDePrueba(encounter, prescriberId)
      )
  );

  await scenario.expectRejected(
    "nutrición NO puede prescribir",
    "FORBIDDEN",
    () =>
      nutricion.rpc(
        "medicationOrders/create",
        recetaDePrueba(encounter, prescriberId)
      )
  );

  await scenario.expectRejected(
    "laboratorio NO puede prescribir",
    "FORBIDDEN",
    () =>
      laboratorio.rpc(
        "medicationOrders/create",
        recetaDePrueba(encounter, prescriberId)
      )
  );

  await scenario.expectRejected(
    "imagenología NO puede prescribir",
    "FORBIDDEN",
    () =>
      imagenes.rpc(
        "medicationOrders/create",
        recetaDePrueba(encounter, prescriberId)
      )
  );

  // Y la contraparte, que es igual de importante: separar el permiso no puede
  // haber dejado sin receta a quien sí prescribe.
  const receta = await physician.rpc<{ id: string }>(
    "medicationOrders/create",
    recetaDePrueba(encounter, prescriberId)
  );
  scenario.record(
    "el médico conserva la prescripción",
    Boolean(receta.id),
    "prescriptions.write"
  );

  // ──────────────────── OTROS LÍMITES DE CADA ROL ───────────────────

  await scenario.expectRejected(
    "laboratorio no abre ni cierra atenciones",
    "FORBIDDEN",
    () =>
      laboratorio.rpc("encounters/create", {
        encounterClass: "AMB",
        patientId: encounter.patientId,
        reasonForVisit: "Recorrido E2E: laboratorio no admite",
        startedAt: new Date().toISOString(),
      })
  );

  await scenario.expectRejected(
    "imagenología no lee documentos clínicos",
    "FORBIDDEN",
    () => imagenes.rpc("clinicalDocuments/list", { encounterId: encounter.id })
  );

  await scenario.expectRejected(
    "psicología no lee el registro de auditoría",
    "FORBIDDEN",
    () => psicologia.rpc("auditEvents/list", { limit: 5, offset: 0 })
  );

  // La receta si se retira —`medicationOrders/delete` existe y es un acto de
  // quien prescribe—. Las observaciones no: `clinicalRecords` no expone borrado
  // porque un registro clinico se corrige, no se borra (R—07).
  await physician.rpc("medicationOrders/delete", { id: receta.id });

  /*
    Se retira la atención que abrió este recorrido.

    No es cosmética: el censo cuenta las atenciones abiertas por unidad, así que
    un recorrido que deja la suya abierta le quita un hueco al siguiente. Con la
    suite corriendo varias veces, `census-beds` acaba fallando por culpa de
    quien se ejecutó antes — que es la peor forma de fallar, porque el fallo no
    está donde está la causa.
  */
  await physician.rpc("encounters/delete", { id: encounter.id });

  return scenario;
}
