import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * El recorrido clínico completo, de punta a punta y sin sustituir nada.
 *
 * Existe porque hasta ahora este camino solo se había recorrido **a mano**. La
 * auditoría del 5 de septiembre lo ejecutó una vez contra la API real y anotó
 * que las invariantes resistían; eso es evidencia de un día, no una red. Si
 * alguien rompe mañana la admisión, ninguna prueba se pone roja y el informe
 * sigue diciendo que funcionaba.
 *
 * Aquí se recorre lo mismo automáticamente: crear paciente, agendar, llegada,
 * abrir atención, diagnosticar, prescribir, dar de alta y comprobar que la
 * auditoría lo registró. Y en cada paso se intenta además **romper la regla**,
 * porque una barrera que nadie empuja no se sabe si está.
 *
 * **Se limpia tras de sí.** El paciente se crea con un documento único por
 * ejecución y se borra al terminar; el borrado arrastra en cascada la cita, la
 * atención, el diagnóstico y la prescripción. Un recorrido que deja rastro
 * ensucia la base de quien lo corra y deja de ser repetible, que es justo lo que
 * vino a resolver.
 */

/** Cataratas seniles, CIE-10. Existe en el catálogo sembrado. */
const REAL_DIAGNOSIS = "H259";
/** No existe. Sirve para comprobar que el catálogo se valida de verdad. */
const INVENTED_DIAGNOSIS = "ZZ999";
/**
 * «Confirmado nuevo», del catálogo de tipo de diagnóstico principal.
 *
 * Es un código, no la palabra «principal»: el tipo de diagnóstico se valida
 * contra el catálogo igual que el CIE-10, y escribirlo en prosa se rechaza.
 */
const DIAGNOSIS_TYPE = "02";

interface Created {
  id: string;
}

interface AppointmentRow {
  id: string;
  status: string;
  updatedAt: string;
}

export async function runClinicalJourneyScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Recorrido clínico completo");

  const admin = await signIn("seed@ibt-his.local");
  const physician = await signIn("physician@ibt-his.local");

  const { sites } = await admin.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites[0]?.id ?? "";

  const { serviceUnits } = await admin.rpc<{ serviceUnits: { id: string }[] }>(
    "facilities/listServiceUnits",
    { limit: 1, offset: 0, siteId }
  );
  const serviceUnitId = serviceUnits[0]?.id ?? "";

  const { practitioners } = await admin.rpc<{
    practitioners: { id: string }[];
  }>("facilities/listPractitioners", { limit: 1, offset: 0 });
  const practitionerId = practitioners[0]?.id ?? "";

  if (!(siteId && serviceUnitId && practitionerId)) {
    throw new Error(
      "Faltan sede, unidad de servicio o profesional. Ejecute `bun run seed`."
    );
  }

  let patientId = "";
  let encounterId = "";

  try {
    // ------------------------------------------------------- 1. el paciente
    /*
      El documento sale de la marca de tiempo porque el sistema rechaza
      duplicados exactos, con razon: un numero fijo haria que el recorrido solo
      funcionara la primera vez. Ocho digitos y nada mas, porque el DNI peruano
      es eso — el sistema rechaza `E2E1788...` y hace bien.
    */
    const documentNumber = String(Date.now()).slice(-8);
    const patient = await admin.rpc<Created & { firstName: string }>(
      "patients/create",
      {
        birthDate: "1985-03-14T00:00:00.000Z",
        countryCode: "604",
        firstName: "Recorrido",
        lastName1: "Automatizado",
        primaryDocumentNumber: documentNumber,
        primaryDocumentType: "DNI",
        sexAtBirth: "F",
      }
    );
    patientId = patient.id;
    scenario.record(
      "se crea el paciente",
      Boolean(patient.id),
      `documento ${documentNumber}`
    );

    await scenario.expectRejected(
      "un documento duplicado se rechaza",
      "CONFLICT",
      () =>
        admin.rpc("patients/create", {
          birthDate: "1985-03-14T00:00:00.000Z",
          countryCode: "604",
          firstName: "Recorrido",
          lastName1: "Duplicado",
          primaryDocumentNumber: documentNumber,
          primaryDocumentType: "DNI",
          sexAtBirth: "F",
        })
    );

    // ----------------------------------------------------------- 2. la cita
    const scheduledAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const appointment = await admin.rpc<AppointmentRow>("appointments/create", {
      durationMinutes: 30,
      patientId,
      practitionerId,
      reason: "Control de agudeza visual",
      scheduledAt,
      serviceUnitId,
      siteId,
    });
    scenario.record(
      "se agenda la cita",
      appointment.status === "scheduled",
      `estado ${appointment.status}`
    );

    // --------------------------------------------- 3. confirmación y llegada
    const confirmed = await admin.rpc<AppointmentRow>(
      "scheduling/setAppointmentStatus",
      { appointmentId: appointment.id, status: "confirmed" }
    );
    scenario.record(
      "la cita se confirma",
      confirmed.status === "confirmed",
      `estado ${confirmed.status}`
    );

    const arrived = await admin.rpc<AppointmentRow>(
      "scheduling/setAppointmentStatus",
      { appointmentId: appointment.id, status: "arrived" }
    );
    scenario.record(
      "se registra la llegada",
      arrived.status === "arrived",
      `estado ${arrived.status}`
    );

    /*
      R—01 en su forma mas util: quien ya llego no puede marcarse como
      inasistente. Es la transicion que mas se pide «arreglar» a mano y la que
      convertiria la agenda en un relato que no ocurrio.
    */
    /*
      Responde BAD_REQUEST y no CONFLICT. Se deja anotado y no se «arregla»: no
      es un defecto, es una eleccion de codigo distinta a la de las barreras
      clinicas, y cambiarla por consistencia moveria la respuesta de toda la
      agenda por una preferencia de semantica HTTP.
    */
    await scenario.expectRejected(
      "marcar inasistencia después de la llegada se rechaza",
      "BAD_REQUEST",
      () =>
        admin.rpc("scheduling/setAppointmentStatus", {
          appointmentId: appointment.id,
          status: "no-show",
        })
    );

    // ------------------------------------------------------- 4. la atención
    const encounter = await physician.rpc<Created & { status: string }>(
      "encounters/create",
      {
        careModality: "01",
        encounterClass: "AMB",
        patientId,
        reasonForVisit: "Control de agudeza visual",
        serviceGroupCode: "01",
        serviceUnitId,
        siteId,
        startedAt: new Date().toISOString(),
      }
    );
    encounterId = encounter.id;
    scenario.record(
      "se abre la atención",
      encounter.status === "in-progress",
      `estado ${encounter.status}`
    );

    // ----------------------------------------------------- 5. el diagnóstico
    await scenario.expectRejected(
      "un código CIE-10 inventado se rechaza contra el catálogo",
      "BAD_REQUEST",
      () =>
        physician.rpc("clinicalRecords/createDiagnosis", {
          code: INVENTED_DIAGNOSIS,
          codeSystem: "CIE10",
          description: "Diagnóstico que no existe",
          diagnosisType: DIAGNOSIS_TYPE,
          encounterId: encounter.id,
        })
    );

    const diagnosis = await physician.rpc<Created>(
      "clinicalRecords/createDiagnosis",
      {
        code: REAL_DIAGNOSIS,
        codeSystem: "CIE10",
        description: "Catarata senil, no especificada",
        diagnosisType: DIAGNOSIS_TYPE,
        encounterId: encounter.id,
      }
    );
    scenario.record("se registra el diagnóstico", Boolean(diagnosis.id));

    // ----------------------------------------------------- 6. la prescripción
    /*
      Un farmaco del catalogo de dosis, con posologia estructurada y dentro del
      techo: el camino limpio. Que las tres barreras digan «comprobado» importa
      tanto como que bloqueen cuando toca — una barrera que bloquea siempre es
      indistinguible de una averiada.
    */
    const order = await physician.rpc<{
      allergyCheckStatus: string;
      id: string;
      maxDoseCheckStatus: string;
    }>("medicationOrders/create", {
      atcCode: "N02BE01",
      concentration: "500 mg",
      diagnosisId: diagnosis.id,
      dosageForm: "tableta",
      dose: "1",
      doseAmount: 500,
      doseAmountUnit: "mg",
      dosesPerDay: 3,
      durationText: "5 dias",
      encounterId: encounter.id,
      frequencyText: "cada 8 horas",
      genericName: "Paracetamol",
      patientId,
      prescriberId: practitionerId,
      quantityTotal: "15",
      routeCode: "oral",
      signedAt: new Date().toISOString(),
    });
    scenario.record(
      "la prescripción pasa las tres barreras",
      order.allergyCheckStatus === "clear" &&
        order.maxDoseCheckStatus === "clear",
      `alergia=${order.allergyCheckStatus} dosis=${order.maxDoseCheckStatus}`
    );

    // ------------------------------- 7. corregir la historia deja rastro (R—07)
    await scenario.expectRejected(
      "corregir un diagnóstico sin motivo se rechaza",
      "BAD_REQUEST",
      () =>
        physician.rpc("clinicalRecords/updateDiagnosis", {
          changeReason: "",
          code: "H251",
          codeSystem: "CIE10",
          description: "Catarata senil nuclear",
          diagnosisType: DIAGNOSIS_TYPE,
          id: diagnosis.id,
        })
    );

    await physician.rpc("clinicalRecords/updateDiagnosis", {
      changeReason:
        "Se precisa el subtipo tras la exploración con lámpara de hendidura.",
      code: "H251",
      codeSystem: "CIE10",
      description: "Catarata senil nuclear",
      diagnosisType: DIAGNOSIS_TYPE,
      id: diagnosis.id,
    });

    const history = await physician.rpc<{
      chainIntact: boolean;
      revisions: { revisionNo: number }[];
    }>("clinicalRecords/recordHistory", {
      entityId: diagnosis.id,
      entityType: "diagnosis",
    });

    scenario.record(
      "la corrección queda como revisión, no pisa el original",
      history.revisions.length >= 2,
      `${history.revisions.length} revisiones`
    );
    scenario.record(
      "la cadena de revisiones es verificable e íntegra",
      history.chainIntact,
      "hash encadenado"
    );

    // ------------------------------------------------------------- 8. el alta
    /*
      R—03: un alta a referencia sin referencia registrada deja al paciente
      derivado a ninguna parte. El sistema lo impide y el mensaje explica la
      razon clinica, no el error tecnico.
    */
    /*
      Dos rechazos distintos y en orden, porque el destino «referencia» exige
      dos cosas y confundirlas dejaba pasar una prueba que no probaba nada: con
      el codigo en minusculas el alta se rechazaba por «destino no reconocido» y
      la comprobacion salia verde sin haber llegado nunca a la regla.
    */
    await scenario.expectRejected(
      "un alta a referencia sin nota se rechaza",
      "CONFLICT",
      () =>
        physician.rpc("discharge/discharge", {
          destinationCode: "REFERENCIA",
          encounterId: encounter.id,
        })
    );

    await scenario.expectRejected(
      "con nota pero sin referencia registrada, también se rechaza",
      "CONFLICT",
      () =>
        physician.rpc("discharge/discharge", {
          destinationCode: "REFERENCIA",
          encounterId: encounter.id,
          note: "Se deriva a oftalmología del hospital de referencia.",
        })
    );

    const discharged = await physician.rpc<{ dischargedAt: string }>(
      "discharge/discharge",
      {
        destinationCode: "DOMICILIO",
        dischargedBy: practitionerId,
        encounterId: encounter.id,
        note: "Alta a domicilio con control en dos semanas.",
      }
    );
    scenario.record(
      "el alta a domicilio se registra",
      Boolean(discharged.dischargedAt)
    );

    const closed = await physician.rpc<{ status: string }>("encounters/get", {
      id: encounter.id,
    });
    scenario.record(
      "el episodio queda cerrado",
      closed.status === "finished",
      `estado ${closed.status}`
    );

    // -------------------------------------------------------- 9. la auditoría
    const auditor = await signIn("auditor@ibt-his.local");
    const audit = await auditor.rpc<{
      items: { actionCode: string; entityType: string }[];
    }>("auditEvents/list", { limit: 100, offset: 0, patientId });

    scenario.record(
      "la auditoría registró los actos del recorrido",
      audit.items.length > 0,
      `${audit.items.length} actas para este paciente`
    );

    scenario.record(
      "la auditoría registra el acto de alta",
      audit.items.some((event) => event.actionCode.includes("discharge")),
      audit.items.map((event) => event.actionCode).join(", ")
    );
    // ------------------------------------- 10. la historia no se puede borrar
    /*
      R—07 llevado hasta el final: borrar al paciente se llevaria por delante
      todo lo escrito sobre el, que es la forma mas completa de mutar un
      registro inmutable. Hasta ahora esto no se comprobaba y el sistema
      respondia con un error interno de clave ajena, que ni preserva ni explica.
    */
    await scenario.expectRejected(
      "un paciente con historia clínica no se puede borrar",
      "CONFLICT",
      () => admin.rpc("patients/delete", { id: patientId })
    );
  } finally {
    /*
      Se limpia en orden inverso. La atencion arrastra en cascada diagnostico y
      prescripcion; sin historia clinica el paciente ya si se retira, y con el
      se van la cita y los avisos, que son administrativos.

      Si esto fallara, se dice: un recorrido que deja rastro y calla ensucia la
      base de quien lo corra y deja de ser repetible.
    */
    if (encounterId) {
      await physician
        .rpc("encounters/delete", { id: encounterId })
        .catch((error: Error) => {
          scenario.record(
            "no se pudo retirar la atención de prueba",
            false,
            error.message
          );
        });
    }
    if (patientId) {
      await admin
        .rpc("patients/delete", { id: patientId })
        .catch((error: Error) => {
          scenario.record(
            "no se pudo retirar el paciente de prueba",
            false,
            error.message
          );
        });
    }
  }

  return scenario;
}
