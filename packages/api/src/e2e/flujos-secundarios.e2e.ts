import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de los routers que estaban implementados y sin recorrido.
 *
 * POR QUE EXISTE
 *
 * La auditoria REST First encontro quince routers sin ninguna comprobacion
 * HTTP. No eran modulos a medias: `referrals`, `consents`, `notifications`,
 * `patient-contacts`, `encounter-participants` y `attachments` tienen entre
 * cuatro y once procedimientos cada uno, contrato de entrada y de salida,
 * permiso, alcance, y **datos reales en la base** —4 referencias, 10
 * consentimientos, 201 notificaciones, 10 contactos, 29 participantes, 17
 * anexos—. Estaban construidos y nadie los habia llamado por HTTP nunca.
 *
 * Eso no es una laguna teorica. La pantalla de retencion tenia exactamente ese
 * perfil —cinco pruebas unitarias, contrato completo, cero E2E— y llevaba meses
 * sin poder crear un solo registro porque ofrecia siete clases que el servidor
 * rechazaba. Lo que ese defecto tenia de invisible se lo daba justamente la
 * ausencia de un recorrido como este.
 *
 * QUE COMPRUEBA
 *
 * La cadena entera de cada dominio: peticion → validacion → autorizacion →
 * persistencia → respuesta. Son sobre todo lecturas, y es deliberado: una
 * lectura que responde con la forma declarada ya demuestra que el contrato, el
 * permiso y el alcance funcionan. Donde se escribe —contactos del paciente— se
 * escribe y se retira, para no dejar residuo que estorbe a otro recorrido.
 *
 * QUE NO COMPRUEBA
 *
 * Las reglas de negocio propias de cada dominio. Este recorrido dice que los
 * endpoints existen y responden; no dice que una contrarreferencia cierre bien
 * el circuito ni que un consentimiento revocado impida lo que deba impedir.
 * Eso es trabajo de un recorrido por dominio, y queda declarado como pendiente.
 */

interface ListaConTotal {
  total: number;
}

export async function runFlujosSecundariosScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Flujos secundarios · lo que estaba construido y nadie había llamado"
  );

  const physician = await signIn("physician@ibt-his.local");

  const { patients } = await physician.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 1, offset: 0 }
  );
  const paciente = patients.at(0);
  const { sites } = await physician.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites.at(0)?.id;

  if (!(paciente && siteId)) {
    scenario.record("hay paciente y sede", false, "sin datos base");
    return scenario;
  }

  // ─────────────────────────── REFERENCIAS ───────────────────────────
  const referencias = await physician.rpc<ListaConTotal>(
    "referrals/listReferrals",
    { direction: "all", limit: 25, offset: 0, siteId }
  );
  scenario.record(
    "referencias: la bandeja de la sede responde",
    typeof referencias.total === "number",
    `${referencias.total} referencia(s) · clinical_records.read`
  );

  // ─────────────────────────── CONSENTIMIENTOS ───────────────────────────
  const consentimientos = await physician.rpc<ListaConTotal>(
    "consents/listConsents",
    { limit: 25, offset: 0, patientId: paciente.id }
  );
  scenario.record(
    "consentimientos: se listan por paciente, con alcance",
    typeof consentimientos.total === "number",
    `${consentimientos.total} consentimiento(s) · patients.read`
  );

  // ─────────────────────────── NOTIFICACIONES ───────────────────────────
  const notificaciones = await physician.rpc<{ items: unknown[] }>(
    "notifications/list",
    { limit: 50, siteId }
  );
  scenario.record(
    "notificaciones: la cola de la sede responde",
    Array.isArray(notificaciones.items),
    `${notificaciones.items.length} en cola`
  );

  // ────────────────── PARTICIPANTES DE LA ATENCIÓN ──────────────────
  const { encounters } = await physician.rpc<{
    encounters: { id: string }[];
  }>("encounters/list", { limit: 1, offset: 0, patientId: paciente.id });
  const encounterId = encounters.at(0)?.id;

  if (encounterId) {
    const participantes = await physician.rpc<ListaConTotal>(
      "encounterParticipants/listEncounterParticipants",
      { encounterId, limit: 25, offset: 0 }
    );
    scenario.record(
      "participantes: quién intervino en la atención",
      typeof participantes.total === "number",
      `${participantes.total} participante(s) · encounters.read`
    );

    const anexos = await physician.rpc<ListaConTotal>(
      "attachments/listAttachmentLinks",
      {
        limit: 25,
        linkedEntityId: encounterId,
        linkedEntityType: "encounter",
        offset: 0,
      }
    );
    scenario.record(
      "anexos: los adjuntos de la atención responden",
      typeof anexos.total === "number",
      `${anexos.total} anexo(s) · attachments.read`
    );
  }

  // ───────────────── CONTACTOS DEL PACIENTE: ida y vuelta ─────────────────
  // El único que escribe. Se elige porque su forma es simple y no arrastra
  // reglas de otro dominio: si el ciclo completo funciona aquí, lo que falla en
  // otro router no será el andamiaje común.
  const antes = await physician.rpc<ListaConTotal>(
    "patientContacts/listPatientContacts",
    { limit: 25, offset: 0, patientId: paciente.id }
  );

  const contacto = await physician.rpc<{ id: string; fullName: string | null }>(
    "patientContacts/createPatientContact",
    {
      contactType: "emergency",
      fullName: "Contacto del recorrido E2E",
      isPrimary: false,
      patientId: paciente.id,
      phone: "999888777",
    }
  );
  scenario.record(
    "contactos: se crea y responde con su id",
    Boolean(contacto.id),
    contacto.fullName ?? ""
  );

  const despues = await physician.rpc<ListaConTotal>(
    "patientContacts/listPatientContacts",
    { limit: 25, offset: 0, patientId: paciente.id }
  );
  scenario.record(
    "y al releer, está: se persistió, no solo respondió",
    despues.total === antes.total + 1,
    `${antes.total} → ${despues.total}`
  );

  await physician.rpc("patientContacts/deletePatientContact", {
    id: contacto.id,
  });
  const final = await physician.rpc<ListaConTotal>(
    "patientContacts/listPatientContacts",
    { limit: 25, offset: 0, patientId: paciente.id }
  );
  scenario.record(
    "el recorrido no deja residuo",
    final.total === antes.total,
    `${final.total} contacto(s), como al empezar`
  );

  // ─────────────────────────── UN NEGATIVO ───────────────────────────
  // Quien factura no lee los consentimientos de un paciente. Se comprueba aquí
  // porque estos routers nunca habían tenido una denegación probada por HTTP.
  const biller = await signIn("billing@ibt-his.local");
  await scenario.expectRejected(
    "quien factura no lee los consentimientos del paciente",
    "FORBIDDEN",
    () =>
      biller.rpc("consents/listConsents", {
        limit: 5,
        offset: 0,
        patientId: paciente.id,
      })
  );

  return scenario;
}
