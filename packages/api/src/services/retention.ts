import { z } from "zod";

/**
 * Clases de retencion documental. Los plazos van en años desde el hecho.
 *
 * **Los plazos siguen siendo los colombianos y no se han validado contra
 * normativa peruana** (GAP-RET-001). Se dejan tal cual a proposito: cambiarlos
 * de memoria seria inventarse un plazo legal, que es peor que arrastrar uno
 * declarado como pendiente. Lo que si se ha ido es `rips_export`, porque la
 * entidad que retenia ya no existe.
 */
export const RETENTION_CLASSES = {
  clinical_record: { durationYears: 15, label: "Historia clínica" },
  minor_clinical_record: {
    durationYears: 15,
    label: "Historia clínica (menor)",
  },
  accounting: { durationYears: 10, label: "Contable / facturación" },
  audit_trail: { durationYears: 10, label: "Trazas de auditoría" },
  consent: { durationYears: 15, label: "Consentimientos" },
  imaging: { durationYears: 5, label: "Imagenología diagnóstica" },
  laboratory: { durationYears: 5, label: "Laboratorio clínico" },
  legal_hold: {
    durationYears: Number.POSITIVE_INFINITY,
    label: "Retención legal indefinida",
  },
} as const;

export type RetentionClass = keyof typeof RETENTION_CLASSES;

export const RETENTION_CLASS_CODES = Object.keys(
  RETENTION_CLASSES
) as RetentionClass[];

export function isRetentionClass(value: string): value is RetentionClass {
  return value in RETENTION_CLASSES;
}

/**
 * Que se puede retener. NO es un catalogo normativo: es la lista de entidades
 * propias de esta plataforma que un registro de retencion puede señalar.
 *
 * Se declara aqui porque hasta ahora no estaba en ningun sitio: el router
 * aceptaba `entityType` como cadena libre y la pantalla ofrecia cinco opciones
 * suyas. Que coincidieran era casualidad.
 */
export const RETENTION_ENTITY_TYPES = {
  patient: { label: "Paciente" },
  encounter: { label: "Atención" },
  clinical_document: { label: "Documento clínico" },
  attachment: { label: "Anexo" },
  ihce_bundle: { label: "IHCE" },
} as const;

export type RetentionEntityType = keyof typeof RETENTION_ENTITY_TYPES;

export const RETENTION_ENTITY_TYPE_CODES = Object.keys(
  RETENTION_ENTITY_TYPES
) as RetentionEntityType[];

export function isRetentionEntityType(
  value: string
): value is RetentionEntityType {
  return value in RETENTION_ENTITY_TYPES;
}

export interface RetentionClassOption {
  code: string;
  /** `null` para la retencion indefinida: no hay numero que enseñar. */
  durationYears: number | null;
  label: string;
}

/**
 * Las clases con su plazo, para que la pantalla las lea del servidor.
 *
 * La pantalla llevaba su propia lista —`hc_paper`, `hc_digital`, `rips`,
 * `interoperabilidad`...— y **ninguna de las siete coincidia con las ocho de
 * aqui**. Cada intento de crear un registro moria en el `.refine()` del router
 * con «Invalid retention class», y como `retention-records` no tenia recorrido
 * E2E, nadie lo vio. Esta funcion existe para que no haya dos listas.
 *
 * OJO: los plazos que devuelve **siguen siendo los colombianos** y no se han
 * validado contra normativa peruana (GAP-RET-001). Exponerlos no los convierte
 * en norma; se exponen porque ocultarlos no los haria mas ciertos.
 */
export function listRetentionClasses(): RetentionClassOption[] {
  return RETENTION_CLASS_CODES.map((code) => ({
    code,
    durationYears: Number.isFinite(RETENTION_CLASSES[code].durationYears)
      ? RETENTION_CLASSES[code].durationYears
      : null,
    label: RETENTION_CLASSES[code].label,
  }));
}

export function listRetentionEntityTypes(): { code: string; label: string }[] {
  return RETENTION_ENTITY_TYPE_CODES.map((code) => ({
    code,
    label: RETENTION_ENTITY_TYPES[code].label,
  }));
}

export function getRetentionDurationYears(classCode: string): number | null {
  if (!isRetentionClass(classCode)) {
    return null;
  }
  return RETENTION_CLASSES[classCode].durationYears;
}

export function getRetentionLabel(classCode: string): string | null {
  if (!isRetentionClass(classCode)) {
    return null;
  }
  return RETENTION_CLASSES[classCode].label;
}

/**
 * Calculate the disposal eligibility date from a trigger date and retention class.
 * Returns null for unknown classes or legal hold (infinite retention).
 */
export function calculateDisposalEligibilityDate(
  triggerDate: Date,
  classCode: string
): Date | null {
  const years = getRetentionDurationYears(classCode);
  if (years === null || years === Number.POSITIVE_INFINITY) {
    return null;
  }

  const result = new Date(triggerDate);
  result.setFullYear(result.getFullYear() + years);
  return result;
}

/**
 * Legal hold schema — captures who placed it, when, and why.
 */
export const legalHoldSchema = z.object({
  placedAt: z.date(),
  placedByUserId: z.string(),
  reason: z.string().min(1),
  referenceNumber: z.string().optional(),
});

export type LegalHold = z.infer<typeof legalHoldSchema>;

/**
 * Check if a retention record is eligible for disposal.
 * A record is NOT eligible if:
 * - legalHoldFlag is true
 * - disposalEligibilityDate is null
 * - disposalEligibilityDate is in the future
 */
export function isEligibleForDisposal(
  legalHoldFlag: boolean,
  disposalEligibilityDate: Date | null
): boolean {
  if (legalHoldFlag) {
    return false;
  }
  if (!disposalEligibilityDate) {
    return false;
  }
  return disposalEligibilityDate.getTime() <= Date.now();
}

/**
 * Build a retention record for a given entity.
 */
export interface RetentionInput {
  entityId: string;
  entityType: string;
  legalHoldFlag?: boolean;
  retentionClass: RetentionClass;
  triggerDate: Date;
}

export function buildRetentionRecord(input: RetentionInput) {
  const disposalEligibilityDate = calculateDisposalEligibilityDate(
    input.triggerDate,
    input.retentionClass
  );

  return {
    entityId: input.entityId,
    entityType: input.entityType,
    retentionClass: input.retentionClass,
    triggerDate: input.triggerDate,
    disposalEligibilityDate,
    legalHoldFlag: input.legalHoldFlag ?? false,
  };
}

/**
 * Default retention class for entity types.
 */
export const DEFAULT_RETENTION_CLASS: Record<string, RetentionClass> = {
  clinical_document: "clinical_record",
  encounter: "clinical_record",
  patient: "clinical_record",
  audit_event: "audit_trail",
  consent_record: "consent",
  data_disclosure_authorization: "consent",
  billing_item: "accounting",
  diagnostic_report: "imaging",
  service_request: "imaging",
  medication_order: "clinical_record",
  procedure_record: "clinical_record",
  observation: "clinical_record",
  diagnosis: "clinical_record",
  interconsultation: "clinical_record",
  incapacity_certificate: "clinical_record",
  attachment: "clinical_record",
  patient_document: "clinical_record",
  ihce_bundle: "clinical_record",
};

export function getDefaultRetentionClass(entityType: string): RetentionClass {
  return DEFAULT_RETENTION_CLASS[entityType] ?? "clinical_record";
}
