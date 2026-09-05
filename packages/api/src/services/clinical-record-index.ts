import {
  attachmentLink,
  binaryObject,
  clinicalDocument,
  clinicalDocumentVersion,
  consentRecord,
  dataDisclosureAuthorization,
  diagnosis,
  encounter,
  ihceBundle,
  incapacityCertificate,
  interconsultation,
  medicationOrder,
  observation,
  patient,
  patientDocument,
  procedureRecord,
  retentionRecord,
  ripsExport,
  ripsExportEncounter,
  serviceRequest,
} from "@ibt-his-platform/db/schema/clinical";
import { ORPCError } from "@orpc/server";
import { eq, inArray } from "drizzle-orm";
import type { Db } from "../context";

export interface ClinicalRecordIndexEntry {
  chronologyDate: Date;
  entityId: string;
  entityType: string;
  hashSha256: string | null;
  metadata: Record<string, unknown>;
  status: string;
  title: string;
  versionId: string | null;
  versionNo: number | null;
}

export interface ClinicalRecordIndex {
  entries: ClinicalRecordIndexEntry[];
  patient: typeof patient.$inferSelect;
  totalCount: number;
  /**
   * Registros del paciente que ningun episodio reclama.
   *
   * Solo se calcula al filtrar por episodio. Existe para que la pantalla pueda
   * decir que hay historia fuera de este episodio: una cronologia que se limita
   * en silencio parece la historia completa del paciente, y quien la lea daria
   * por inexistente lo que solo esta en otro sitio.
   */
  unlinkedCount?: number;
}

/**
 * Separa las entradas de un episodio del resto de la historia.
 *
 * Devuelve tambien las que quedan fuera, para que quien muestre la cronologia
 * pueda decirlo. Un filtro silencioso convierte «esto es lo de este episodio»
 * en «esto es todo lo que hay», que es una lectura peligrosa de una historia
 * clinica.
 */
export function partitionByEncounter(
  entries: ClinicalRecordIndexEntry[],
  encounterId: string
): { ofEncounter: ClinicalRecordIndexEntry[]; unlinkedCount: number } {
  const ofEncounter = entries.filter(
    (entry) => entry.metadata.encounterId === encounterId
  );
  return { ofEncounter, unlinkedCount: entries.length - ofEncounter.length };
}

export interface BuildIndexInput {
  dateFrom?: Date;
  dateTo?: Date;
  db: Db;
  /** Limita la cronologia a un episodio del paciente. */
  encounterId?: string;
  entityTypes?: string[];
  patientId: string;
}

type AddEntryFn = (
  entityType: string,
  entityId: string,
  chronologyDate: Date,
  title: string,
  status: string,
  metadata: Record<string, unknown>,
  options?: {
    hashSha256?: string | null;
    versionNo?: number | null;
    versionId?: string | null;
  }
) => void;

function buildAddEntry(
  entries: ClinicalRecordIndexEntry[],
  dateFrom?: Date,
  dateTo?: Date,
  entityTypes?: string[]
): AddEntryFn {
  return (
    entityType,
    entityId,
    chronologyDate,
    title,
    status,
    metadata,
    options
  ) => {
    if (entityTypes && !entityTypes.includes(entityType)) {
      return;
    }
    if (dateFrom && chronologyDate < dateFrom) {
      return;
    }
    if (dateTo && chronologyDate > dateTo) {
      return;
    }
    entries.push({
      chronologyDate,
      entityId,
      entityType,
      hashSha256: options?.hashSha256 ?? null,
      metadata,
      status,
      title,
      versionNo: options?.versionNo ?? null,
      versionId: options?.versionId ?? null,
    });
  };
}

async function collectDocuments(
  db: Db,
  patientId: string,
  addEntry: AddEntryFn
): Promise<void> {
  const documents = await db
    .select()
    .from(clinicalDocument)
    .where(eq(clinicalDocument.patientId, patientId));

  const documentIds = documents.map((d) => d.id);
  const versions =
    documentIds.length > 0
      ? await db
          .select()
          .from(clinicalDocumentVersion)
          .where(inArray(clinicalDocumentVersion.documentId, documentIds))
      : [];

  const versionsByDocument = new Map<
    string,
    (typeof clinicalDocumentVersion.$inferSelect)[]
  >();
  for (const v of versions) {
    const list = versionsByDocument.get(v.documentId) ?? [];
    list.push(v);
    versionsByDocument.set(v.documentId, list);
  }

  for (const doc of documents) {
    const docVersions = versionsByDocument.get(doc.id) ?? [];
    const currentVersion = docVersions.find((v) => v.isCurrent);
    addEntry(
      "clinical_document",
      doc.id,
      doc.createdAt,
      `Documento: ${doc.documentType}`,
      doc.status,
      {
        documentType: doc.documentType,
        encounterId: doc.encounterId,
        versions: docVersions.length,
      },
      {
        hashSha256: currentVersion?.hashSha256 ?? null,
        versionNo: currentVersion?.versionNo ?? null,
        versionId: currentVersion?.id ?? null,
      }
    );
  }
}

async function collectDiagnoses(
  db: Db,
  _patientId: string,
  addEntry: AddEntryFn,
  encounterIds: string[]
): Promise<void> {
  if (encounterIds.length === 0) {
    return;
  }
  // Se trae el inicio del episodio para fechar los diagnosticos sin `onsetAt`.
  //
  // Antes se usaba `Date.now()`, que ponia todo diagnostico sin fecha de inicio
  // —la mayoria— en el instante de abrir la pantalla: en un indice desordenaba;
  // en una cronologia miente, porque los coloca encima de lo que si ocurrio hoy
  // como si acabaran de registrarse.
  const rows = await db
    .select({
      code: diagnosis.code,
      codeSystem: diagnosis.codeSystem,
      description: diagnosis.description,
      diagnosisType: diagnosis.diagnosisType,
      encounterId: diagnosis.encounterId,
      encounterStartedAt: encounter.startedAt,
      id: diagnosis.id,
      onsetAt: diagnosis.onsetAt,
    })
    .from(diagnosis)
    .innerJoin(encounter, eq(diagnosis.encounterId, encounter.id))
    .where(inArray(diagnosis.encounterId, encounterIds));
  for (const dx of rows) {
    addEntry(
      "diagnosis",
      dx.id,
      dx.onsetAt ?? dx.encounterStartedAt,
      `Diagnóstico: ${dx.code}`,
      dx.diagnosisType,
      {
        code: dx.code,
        codeSystem: dx.codeSystem,
        description: dx.description,
        encounterId: dx.encounterId,
      }
    );
  }
}

async function collectObservations(
  db: Db,
  patientId: string,
  addEntry: AddEntryFn
): Promise<void> {
  const rows = await db
    .select()
    .from(observation)
    .where(eq(observation.patientId, patientId));
  for (const obs of rows) {
    addEntry(
      "observation",
      obs.id,
      obs.observedAt,
      `Observación: ${obs.observationType}`,
      obs.status,
      {
        code: obs.code,
        encounterId: obs.encounterId,
        observationType: obs.observationType,
        valueText: obs.valueText,
        valueUnit: obs.valueUnit,
      }
    );
  }
}

async function collectProcedures(
  db: Db,
  patientId: string,
  addEntry: AddEntryFn
): Promise<void> {
  const rows = await db
    .select()
    .from(procedureRecord)
    .where(eq(procedureRecord.patientId, patientId));
  for (const proc of rows) {
    addEntry(
      "procedure",
      proc.id,
      proc.performedAt ? new Date(proc.performedAt) : new Date(),
      `Procedimiento: ${proc.cupsCode}`,
      proc.status,
      {
        cupsCode: proc.cupsCode,
        description: proc.description,
        encounterId: proc.encounterId,
      }
    );
  }
}

async function collectMedications(
  db: Db,
  patientId: string,
  addEntry: AddEntryFn
): Promise<void> {
  const rows = await db
    .select()
    .from(medicationOrder)
    .where(eq(medicationOrder.patientId, patientId));
  for (const med of rows) {
    addEntry(
      "medication_order",
      med.id,
      med.signedAt,
      `Medicamento: ${med.genericName}`,
      med.status,
      {
        concentration: med.concentration,
        dose: med.dose,
        encounterId: med.encounterId,
        genericName: med.genericName,
      }
    );
  }
}

async function collectServiceRequests(
  db: Db,
  patientId: string,
  addEntry: AddEntryFn
): Promise<void> {
  const rows = await db
    .select()
    .from(serviceRequest)
    .where(eq(serviceRequest.patientId, patientId));
  for (const sr of rows) {
    addEntry(
      "service_request",
      sr.id,
      sr.requestedAt,
      `Orden: ${sr.requestType}`,
      sr.status,
      {
        encounterId: sr.encounterId,
        priority: sr.priority,
        requestCode: sr.requestCode,
      }
    );
  }
}

async function collectInterconsultations(
  db: Db,
  _patientId: string,
  addEntry: AddEntryFn,
  encounterIds: string[]
): Promise<void> {
  if (encounterIds.length === 0) {
    return;
  }
  const rows = await db
    .select()
    .from(interconsultation)
    .where(inArray(interconsultation.encounterId, encounterIds));
  for (const ic of rows) {
    addEntry(
      "interconsultation",
      ic.id,
      ic.requestedAt,
      `Interconsulta: ${ic.requestedSpecialty}`,
      ic.status,
      {
        encounterId: ic.encounterId,
        reasonText: ic.reasonText,
      }
    );
  }
}

async function collectIncapacities(
  db: Db,
  patientId: string,
  addEntry: AddEntryFn
): Promise<void> {
  const rows = await db
    .select()
    .from(incapacityCertificate)
    .where(eq(incapacityCertificate.patientId, patientId));
  for (const inc of rows) {
    addEntry(
      "incapacity_certificate",
      inc.id,
      inc.issuedAt,
      "Incapacidad",
      "active",
      {
        conceptText: inc.conceptText,
        endDate: inc.endDate,
        encounterId: inc.encounterId,
        startDate: inc.startDate,
      }
    );
  }
}

async function collectIhceBundles(
  db: Db,
  _patientId: string,
  addEntry: AddEntryFn,
  encounterIds: string[]
): Promise<void> {
  if (encounterIds.length === 0) {
    return;
  }
  const rows = await db
    .select()
    .from(ihceBundle)
    .where(inArray(ihceBundle.encounterId, encounterIds));
  for (const bundle of rows) {
    addEntry(
      "ihce_bundle",
      bundle.id,
      bundle.generatedAt,
      `Bundle IHCE: ${bundle.bundleType}`,
      bundle.status,
      {
        encounterId: bundle.encounterId,
      }
    );
  }
}

async function collectConsents(
  db: Db,
  patientId: string,
  addEntry: AddEntryFn
): Promise<void> {
  const rows = await db
    .select()
    .from(consentRecord)
    .where(eq(consentRecord.patientId, patientId));
  for (const consent of rows) {
    addEntry(
      "consent",
      consent.id,
      consent.signedAt,
      `Consentimiento: ${consent.consentType}`,
      consent.revokedAt ? "revoked" : "active",
      {
        consentType: consent.consentType,
        decision: consent.decision,
        encounterId: consent.encounterId,
      }
    );
  }
}

async function collectDisclosures(
  db: Db,
  patientId: string,
  addEntry: AddEntryFn
): Promise<void> {
  const rows = await db
    .select()
    .from(dataDisclosureAuthorization)
    .where(eq(dataDisclosureAuthorization.patientId, patientId));
  for (const dd of rows) {
    addEntry(
      "data_disclosure",
      dd.id,
      dd.grantedAt,
      `Autorización divulgación: ${dd.thirdPartyName}`,
      dd.revokedAt ? "revoked" : "active",
      {
        legalBasis: dd.legalBasis,
        purposeCode: dd.purposeCode,
        thirdPartyName: dd.thirdPartyName,
      }
    );
  }
}

async function collectPatientDocuments(
  db: Db,
  patientId: string,
  addEntry: AddEntryFn
): Promise<void> {
  const rows = await db
    .select()
    .from(patientDocument)
    .where(eq(patientDocument.patientId, patientId));
  for (const pd of rows) {
    addEntry(
      "patient_document",
      pd.id,
      pd.createdAt,
      `Documento adjunto: ${pd.originalFileName}`,
      pd.status,
      {
        mimeType: pd.mimeType,
        sizeBytes: pd.sizeBytes,
        summaryText: pd.summaryText,
      }
    );
  }
}

async function collectAttachments(
  db: Db,
  _patientId: string,
  addEntry: AddEntryFn,
  linkedEntityIds: string[]
): Promise<void> {
  if (linkedEntityIds.length === 0) {
    return;
  }

  const rows = await db
    .select({
      attachment: attachmentLink,
      binary: binaryObject,
    })
    .from(attachmentLink)
    .innerJoin(binaryObject, eq(attachmentLink.binaryId, binaryObject.id))
    .where(inArray(attachmentLink.linkedEntityId, linkedEntityIds));

  for (const al of rows) {
    addEntry(
      "attachment",
      al.attachment.id,
      al.attachment.capturedAt,
      `Anexo: ${al.attachment.title}`,
      al.attachment.classification,
      {
        hashSha256: al.binary.hashSha256,
        linkedEntityType: al.attachment.linkedEntityType,
        mimeType: al.binary.mimeType,
        sizeBytes: al.binary.sizeBytes,
      }
    );
  }
}

async function collectRipsExports(
  db: Db,
  patientId: string,
  addEntry: AddEntryFn
): Promise<void> {
  const rows = await db
    .select({
      export: ripsExport,
      link: ripsExportEncounter,
    })
    .from(ripsExportEncounter)
    .innerJoin(ripsExport, eq(ripsExportEncounter.ripsExportId, ripsExport.id))
    .where(eq(ripsExportEncounter.patientId, patientId));

  for (const re of rows) {
    addEntry(
      "rips_export",
      re.link.id,
      re.link.includedAt,
      "Exportación RIPS",
      re.export.status,
      {
        exportId: re.export.id,
        operationType: re.export.operationType,
        periodFrom: re.export.periodFrom,
        periodTo: re.export.periodTo,
      }
    );
  }
}

async function collectRetentions(
  db: Db,
  patientId: string,
  addEntry: AddEntryFn
): Promise<void> {
  const rows = await db
    .select()
    .from(retentionRecord)
    .where(eq(retentionRecord.entityId, patientId));
  for (const ret of rows) {
    addEntry(
      "retention_record",
      ret.id,
      ret.triggerDate,
      `Retención: ${ret.retentionClass}`,
      ret.legalHoldFlag ? "legal_hold" : "active",
      {
        disposalEligibilityDate: ret.disposalEligibilityDate,
        entityType: ret.entityType,
        retentionClass: ret.retentionClass,
      }
    );
  }
}

export async function buildClinicalRecordIndex(
  input: BuildIndexInput
): Promise<ClinicalRecordIndex> {
  const { db, patientId, dateFrom, dateTo, encounterId, entityTypes } = input;

  const [patientRecord] = await db
    .select()
    .from(patient)
    .where(eq(patient.id, patientId))
    .limit(1);

  if (!patientRecord) {
    throw new ORPCError("NOT_FOUND", {
      message: "Patient not found.",
    });
  }

  const entries: ClinicalRecordIndexEntry[] = [];
  const addEntry = buildAddEntry(entries, dateFrom, dateTo, entityTypes);

  await collectDocuments(db, patientId, addEntry);

  const encounters = await db
    .select()
    .from(encounter)
    .where(eq(encounter.patientId, patientId));
  const encounterIds = encounters.map((e) => e.id);

  await Promise.all([
    collectDiagnoses(db, patientId, addEntry, encounterIds),
    collectObservations(db, patientId, addEntry),
    collectProcedures(db, patientId, addEntry),
    collectMedications(db, patientId, addEntry),
    collectServiceRequests(db, patientId, addEntry),
    collectInterconsultations(db, patientId, addEntry, encounterIds),
    collectIncapacities(db, patientId, addEntry),
    collectIhceBundles(db, patientId, addEntry, encounterIds),
  ]);

  const [documents, medications, services] = await Promise.all([
    db
      .select({ id: clinicalDocument.id })
      .from(clinicalDocument)
      .where(eq(clinicalDocument.patientId, patientId)),
    db
      .select({ id: medicationOrder.id })
      .from(medicationOrder)
      .where(eq(medicationOrder.patientId, patientId)),
    db
      .select({ id: serviceRequest.id })
      .from(serviceRequest)
      .where(eq(serviceRequest.patientId, patientId)),
  ]);

  const linkedEntityIds = [
    patientId,
    ...encounterIds,
    ...documents.map((d) => d.id),
    ...medications.map((m) => m.id),
    ...services.map((s) => s.id),
  ];

  await Promise.all([
    collectConsents(db, patientId, addEntry),
    collectDisclosures(db, patientId, addEntry),
    collectPatientDocuments(db, patientId, addEntry),
    collectAttachments(db, patientId, addEntry, linkedEntityIds),
    collectRipsExports(db, patientId, addEntry),
    collectRetentions(db, patientId, addEntry),
  ]);

  entries.sort(
    (a, b) => b.chronologyDate.getTime() - a.chronologyDate.getTime()
  );

  if (!encounterId) {
    return {
      entries,
      patient: patientRecord,
      totalCount: entries.length,
    };
  }

  // Se filtra sobre el indice ya construido en vez de repetir cada consulta
  // acotada, porque el vinculo con el episodio vive en los metadatos de cada
  // entrada y no en una sola tabla.
  const { ofEncounter, unlinkedCount } = partitionByEncounter(
    entries,
    encounterId
  );

  return {
    entries: ofEncounter,
    patient: patientRecord,
    totalCount: ofEncounter.length,
    unlinkedCount,
  };
}
