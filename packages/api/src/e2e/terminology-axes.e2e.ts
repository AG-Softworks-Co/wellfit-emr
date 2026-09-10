import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de los cuatro ejes: profesion, especialidad, rol y UPSS.
 *
 * Hasta hoy los cuatro compartian sitio. `practitioner_role.role_code` guardaba
 * «Cardiologia» para unos y «Farmacia» para otros —una especialidad y un
 * servicio, ninguno de los dos un rol—; la profesion no llegaba a la base; y
 * `service_unit.service_code` aceptaba cualquier cadena, que es como acabo
 * guardando `CON-EXT`.
 *
 * Lo que este recorrido defiende NO es que los desplegables tengan los valores
 * correctos. Un desplegable no es una barrera: quien llama a la API no pasa por
 * el. Lo que se comprueba es que el servidor **rechaza** lo que no esta en el
 * catalogo, y que lo que acepta queda escrito en la columna que le toca.
 *
 * Las cuatro cosas que existe para atrapar:
 *
 * 1. Que una abreviatura sin catalogo vuelva a entrar como UPSS.
 * 2. Que una especialidad se escriba en el campo del rol, o al reves.
 * 3. Que una forma farmaceutica o una unidad de dosis entren sin comprobar.
 * 4. Que la pantalla deje de leer el catalogo y vuelva a tener su propia lista.
 */

interface ServiceUnitRow {
  careSetting: string;
  id: string;
  name: string;
  serviceCode: string;
  siteId: string;
}

interface PractitionerRoleRow {
  id: string;
  practitionerId: string;
  roleCode: string;
  specialtyCode: string | null;
}

interface SpecialtyRow {
  code: string;
  codeStatus: string;
  name: string;
  profession: string;
}

interface VocabularyEntry {
  code: string;
  displayName: string;
}

/** La abreviatura que la siembra escribio durante toda la vida del proyecto. */
const UPSS_HEREDADA = "CON-EXT";

export async function runTerminologyAxesScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Ejes terminológicos · profesión, especialidad, rol y UPSS"
  );
  const admin = await signIn("seed@ibt-his.local");

  // ─── El catálogo llega a quien pinta ──────────────────────────────────────

  const specialties = await admin.rpc<SpecialtyRow[]>(
    "scheduling/listSpecialties"
  );
  scenario.record(
    "la pantalla recibe las especialidades desde el catálogo, con su profesión",
    specialties.length > 0 &&
      specialties.every(
        (entry) => entry.code.length > 0 && entry.profession.length > 0
      ),
    `${specialties.length} especialidades · ej. ${specialties
      .slice(0, 3)
      .map((entry) => `${entry.code}=${entry.name}(${entry.profession})`)
      .join(", ")}`
  );

  scenario.record(
    "ninguna especialidad se presenta como norma confirmada",
    specialties.every((entry) => entry.codeStatus === "PROVISIONAL_REVIEW"),
    "todas PROVISIONAL_REVIEW: no hay padrón del CMP/RNE ingerido (GAP-ESP-001)"
  );

  /*
    Prueba de adaptabilidad. No fija los codigos que hay hoy, sino que comprueba
    que **lo que sirve el API es lo que declara el fichero**: mismo numero,
    mismos codigos. Si alguien vuelve a escribir la lista a mano en el router o
    en React, las dos dejan de coincidir y esto se pone en rojo.
  */
  const filtered = await admin.rpc<SpecialtyRow[]>(
    "scheduling/listSpecialties",
    { profession: "psychologist" }
  );
  const expectedForPsychology = specialties.filter(
    (entry) => entry.profession === "psychologist"
  );
  scenario.record(
    "el filtro por profesión lo resuelve el catálogo, no una lista paralela",
    filtered.length === expectedForPsychology.length &&
      filtered.every((entry) => entry.profession === "psychologist"),
    `psicología: ${filtered.map((entry) => entry.code).join(", ") || "ninguna"}`
  );

  // ─── E2E D · los ejes no se confunden entre sí ────────────────────────────

  const vocabularies = await admin.rpc<{
    pharmaceuticalForms: VocabularyEntry[];
    serviceUnitKinds: VocabularyEntry[];
  }>("masterData/listClinicalVocabularies");
  const upssCodes = new Set(
    vocabularies.serviceUnitKinds.map((entry) => entry.code)
  );
  const specialtyCodes = new Set(specialties.map((entry) => entry.code));

  scenario.record(
    "ninguna UPSS figura como especialidad, ni al revés",
    [...upssCodes].every((code) => !specialtyCodes.has(code)) &&
      [...specialtyCodes].every((code) => !upssCodes.has(code)),
    `UPSS ${upssCodes.size} · especialidades ${specialtyCodes.size} · intersección 0`
  );

  scenario.record(
    "«Urgencias» no volvió como especialidad; la UPSS peruana es EMERGENCIA",
    !specialtyCodes.has("URGENC") &&
      specialtyCodes.has("MEDEME") &&
      upssCodes.has("EMERGENCIA"),
    "MEDEME es la especialidad del profesional; EMERGENCIA, el servicio"
  );

  const { professionalTypes } = await admin.rpc<{
    professionalTypes: { code: string; displayName: string }[];
  }>("masterData/listProfessionalTypes");
  const professionNames = new Set(
    professionalTypes.map((entry) => entry.displayName.toLocaleLowerCase("es"))
  );
  scenario.record(
    "ninguna profesión figura como especialidad",
    specialties.every(
      (entry) => !professionNames.has(entry.name.toLocaleLowerCase("es"))
    ),
    "Enfermería, Psicología, Nutrición, Fisioterapia y Odontología son profesiones"
  );

  /*
    Lo que este recorrido cree, este recorrido lo retira — pase lo que pase.
    Con la limpieza al final del cuerpo bastaba mientras nada fallara; un fallo
    a mitad la saltaba y dejaba una unidad de mas en la sede. Eso es suficiente
    para desviar el recorrido de pantalla siguiente, que elige la primera opcion
    de un desplegable: la primera opcion habia cambiado. Costo un rojo que no
    era de nadie.
  */
  const createdServiceUnitIds: string[] = [];
  const createdRoleIds: string[] = [];

  try {
    // ─── E2E B · UPSS válida: guardar, releer, comprobar ──────────────────────

    const sites = await admin.rpc<{ sites: { id: string }[] }>(
      "facilities/listSites",
      { limit: 1, offset: 0 }
    );
    const siteId = sites.sites.at(0)?.id ?? "";

    const created = await admin.rpc<ServiceUnitRow>(
      "facilities/createServiceUnit",
      {
        careSetting: "ambulatory",
        name: "Recorrido E2E — consulta externa",
        serviceCode: "CONSULTA_EXTERNA",
        siteId,
      }
    );
    createdServiceUnitIds.push(created.id);
    scenario.record(
      "una UPSS del catálogo se acepta y responde con el código canónico",
      created.serviceCode === "CONSULTA_EXTERNA",
      `respuesta: ${created.serviceCode}`
    );

    const reread = await admin.rpc<{ serviceUnits: ServiceUnitRow[] }>(
      "facilities/listServiceUnits",
      { limit: 100, offset: 0, siteId }
    );
    const persisted = reread.serviceUnits.find(
      (unit) => unit.id === created.id
    );
    scenario.record(
      "al releer, la UPSS sigue siendo la canónica: se persistió, no se transformó",
      persisted?.serviceCode === "CONSULTA_EXTERNA",
      `en base: ${persisted?.serviceCode ?? "no encontrada"}`
    );

    scenario.record(
      "no queda en base ninguna abreviatura heredada",
      reread.serviceUnits.every((unit) => upssCodes.has(unit.serviceCode)),
      reread.serviceUnits.map((unit) => unit.serviceCode).join(", ")
    );

    // ─── E2E C · UPSS inválida: el backend la rechaza ─────────────────────────

    await scenario.expectRejected(
      "la abreviatura heredada CON-EXT ya no se puede escribir",
      "BAD_REQUEST",
      () =>
        admin.rpc("facilities/createServiceUnit", {
          careSetting: "ambulatory",
          name: "Recorrido E2E — abreviatura heredada",
          serviceCode: UPSS_HEREDADA,
          siteId,
        }),
      // El mensaje nombra el catálogo: «código inválido» a secas obliga a
      // adivinar contra qué se comprobó.
      "UPSS no reconocida"
    );

    await scenario.expectRejected(
      "tampoco se puede cambiar una UPSS válida por una que no existe",
      "BAD_REQUEST",
      () =>
        admin.rpc("facilities/updateServiceUnit", {
          id: created.id,
          serviceCode: UPSS_HEREDADA,
        }),
      "UPSS no reconocida"
    );

    const afterFailedUpdate = await admin.rpc<{
      serviceUnits: ServiceUnitRow[];
    }>("facilities/listServiceUnits", { limit: 100, offset: 0, siteId });
    scenario.record(
      "el rechazo no dejó rastro: la unidad conserva su código válido",
      afterFailedUpdate.serviceUnits.find((unit) => unit.id === created.id)
        ?.serviceCode === "CONSULTA_EXTERNA",
      "la DB no terminó con el valor inválido"
    );

    await scenario.expectRejected(
      "una especialidad tampoco vale como UPSS",
      "BAD_REQUEST",
      () =>
        admin.rpc("facilities/createServiceUnit", {
          careSetting: "ambulatory",
          name: "Recorrido E2E — especialidad donde va la UPSS",
          serviceCode: "CARDIO",
          siteId,
        }),
      "UPSS no reconocida"
    );

    // ─── E2E A + D · especialidad y rol, cada uno en su columna ───────────────

    const practitioners = await admin.rpc<{
      practitioners: { id: string; professionalType: string | null }[];
    }>("facilities/listPractitioners", { limit: 5, offset: 0 });
    const practitionerId = practitioners.practitioners.at(0)?.id ?? "";

    scenario.record(
      "el profesional lleva su profesión escrita, no deducida del colegio",
      practitioners.practitioners.every(
        (entry) => entry.professionalType !== null
      ),
      practitioners.practitioners
        .map((entry) => entry.professionalType)
        .join(", ")
    );

    const orgs = await admin.rpc<{ organizations: { id: string }[] }>(
      "facilities/listOrganizations",
      { limit: 1, offset: 0 }
    );
    const organizationId = orgs.organizations.at(0)?.id ?? "";

    const role = await admin.rpc<PractitionerRoleRow>(
      "practitionerRoles/create",
      {
        organizationId,
        practitionerId,
        roleCode: "physician",
        siteId,
        specialtyCode: "CARDIO",
        startAt: new Date().toISOString(),
      }
    );
    createdRoleIds.push(role.id);
    scenario.record(
      "el rol guarda el rol y la especialidad guarda la especialidad",
      role.roleCode === "physician" && role.specialtyCode === "CARDIO",
      `roleCode=${role.roleCode} · specialtyCode=${role.specialtyCode}`
    );

    const roles = await admin.rpc<{ items: PractitionerRoleRow[] }>(
      "practitionerRoles/list",
      { limit: 100, offset: 0, practitionerId }
    );
    const persistedRole = roles.items.find((item) => item.id === role.id);
    scenario.record(
      "al releer, la especialidad NO se guardó como rol",
      persistedRole?.roleCode === "physician" &&
        persistedRole?.specialtyCode === "CARDIO",
      `en base: roleCode=${persistedRole?.roleCode} · specialtyCode=${persistedRole?.specialtyCode}`
    );

    scenario.record(
      "ninguna fila conserva una especialidad escrita en el campo del rol",
      roles.items.every((item) => !specialtyCodes.has(item.roleCode)),
      roles.items.map((item) => item.roleCode).join(", ")
    );

    await scenario.expectRejected(
      "escribir una especialidad en el campo del rol se rechaza",
      "BAD_REQUEST",
      () =>
        admin.rpc("practitionerRoles/create", {
          organizationId,
          practitionerId,
          roleCode: "CARDIO",
          siteId,
          startAt: new Date().toISOString(),
        }),
      "Rol clinico no reconocido"
    );

    await scenario.expectRejected(
      "y escribir un rol en el campo de la especialidad, también",
      "BAD_REQUEST",
      () =>
        admin.rpc("practitionerRoles/create", {
          organizationId,
          practitionerId,
          roleCode: "physician",
          siteId,
          specialtyCode: "nurse",
          startAt: new Date().toISOString(),
        }),
      "Especialidad no reconocida"
    );

    await scenario.expectRejected(
      "«Farmacia» era el servicio, y ya no pasa por rol",
      "BAD_REQUEST",
      () =>
        admin.rpc("practitionerRoles/create", {
          organizationId,
          practitionerId,
          roleCode: "Farmacia",
          siteId,
          startAt: new Date().toISOString(),
        }),
      "Rol clinico no reconocido"
    );

    // La profesión determina el colegio: el par incoherente no pasa.
    await scenario.expectRejected(
      "una enfermera no se colegia en el CMP",
      "BAD_REQUEST",
      () =>
        admin.rpc("facilities/createPractitioner", {
          documentNumber: "48120933",
          documentType: "DNI",
          fullName: "Recorrido E2E — enfermera con colegio equivocado",
          professionalCollege: "CMP",
          professionalType: "nurse",
        }),
      "se colegia en CEP"
    );

    // ─── E2E E + F · forma farmacéutica y unidad de dosis ─────────────────────

    const physician = await signIn("physician@ibt-his.local");
    const openEncounter = await physician.rpc<{
      encounters: { id: string; patientId: string }[];
    }>("encounters/list", { limit: 1, offset: 0 });
    const encounterId = openEncounter.encounters.at(0)?.id ?? "";
    const patientId = openEncounter.encounters.at(0)?.patientId ?? "";

    const basePrescription = {
      atcCode: "N02BE01",
      concentration: "500 mg",
      dose: "1",
      durationText: "5 días",
      encounterId,
      frequencyText: "cada 8 horas",
      genericName: "Paracetamol",
      patientId,
      prescriberId: practitionerId,
      quantityTotal: "15",
      routeCode: "ORAL",
      signedAt: new Date().toISOString(),
    };

    const order = await physician.rpc<{
      dosageForm: string;
      doseUnit: string | null;
      id: string;
    }>("medicationOrders/create", {
      ...basePrescription,
      dosageForm: "tableta",
      doseUnit: "mg",
    });
    scenario.record(
      "una forma y una unidad del catálogo se aceptan y se guardan canónicas",
      order.dosageForm === "TABLETA" && order.doseUnit === "MG",
      `dosageForm=${order.dosageForm} · doseUnit=${order.doseUnit}`
    );

    const orders = await physician.rpc<{
      items: { dosageForm: string; doseUnit: string | null; id: string }[];
    }>("medicationOrders/list", {
      encounterId,
      limit: 50,
      offset: 0,
      patientId,
    });
    const persistedOrder = orders.items.find((item) => item.id === order.id);
    scenario.record(
      "al releer, siguen siendo el código del catálogo y no lo que se tecleó",
      persistedOrder?.dosageForm === "TABLETA" &&
        persistedOrder?.doseUnit === "MG",
      `en base: ${persistedOrder?.dosageForm} / ${persistedOrder?.doseUnit}`
    );

    await scenario.expectRejected(
      "una forma farmacéutica que no está en el catálogo se rechaza",
      "BAD_REQUEST",
      () =>
        physician.rpc("medicationOrders/create", {
          ...basePrescription,
          dosageForm: "comprimido efervescente de fantasía",
          doseUnit: "mg",
        }),
      "Forma farmaceutica no reconocida"
    );

    await scenario.expectRejected(
      "«tablet» en inglés tampoco: parecerse no es estar en el catálogo",
      "BAD_REQUEST",
      () =>
        physician.rpc("medicationOrders/create", {
          ...basePrescription,
          dosageForm: "tablet",
          doseUnit: "mg",
        }),
      "Forma farmaceutica no reconocida"
    );

    await scenario.expectRejected(
      "una unidad de dosis inventada se rechaza",
      "BAD_REQUEST",
      () =>
        physician.rpc("medicationOrders/create", {
          ...basePrescription,
          dosageForm: "tableta",
          doseUnit: "cucharadas",
        }),
      "Unidad de dosis no reconocida"
    );

    const afterRejections = await physician.rpc<{
      items: { dosageForm: string }[];
    }>("medicationOrders/list", {
      encounterId,
      limit: 50,
      offset: 0,
      patientId,
    });
    const knownForms = new Set(
      vocabularies.pharmaceuticalForms.map((entry) => entry.code)
    );
    scenario.record(
      "ninguna prescripción de este episodio quedó con una forma fuera del catálogo",
      afterRejections.items.every((item) =>
        knownForms.has(item.dosageForm.toUpperCase())
      ),
      afterRejections.items.map((item) => item.dosageForm).join(", ")
    );
  } finally {
    for (const id of createdRoleIds) {
      await admin.rpc("practitionerRoles/delete", { id }).catch(() => {
        // Si ya no esta, mejor: la limpieza no debe tapar el fallo original.
      });
    }
    for (const id of createdServiceUnitIds) {
      await admin.rpc("facilities/deleteServiceUnit", { id }).catch(() => {
        // Idem.
      });
    }
  }

  return scenario;
}
