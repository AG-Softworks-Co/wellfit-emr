import { z } from "zod";

/**
 * Retention classes aligned with Colombian healthcare regulation.
 * Durations are in years from the trigger date.
 */
export const RETENTION_CLASSES = {
  clinical_record: { durationYears: 15, label: "Historia clínica" },
  minor_clinical_record: {
    durationYears: 15,
    label: "Historia clínica (menor)",
  },
  accounting: { durationYears: 10, label: "Contable / facturación" },
  rips_export: { durationYears: 5, label: "RIPS / FEV" },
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
  rips_export: "rips_export",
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
