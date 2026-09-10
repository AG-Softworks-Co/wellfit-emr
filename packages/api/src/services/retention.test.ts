import { describe, expect, it } from "bun:test";

import {
  buildRetentionRecord,
  calculateDisposalEligibilityDate,
  DEFAULT_RETENTION_CLASS,
  getDefaultRetentionClass,
  getRetentionDurationYears,
  getRetentionLabel,
  isEligibleForDisposal,
  isRetentionClass,
  RETENTION_CLASSES,
} from "./retention";

describe("retention classes", () => {
  it("has defined classes with durations", () => {
    expect(RETENTION_CLASSES.clinical_record.durationYears).toBe(15);
    expect(RETENTION_CLASSES.accounting.durationYears).toBe(10);
    expect(RETENTION_CLASSES.imaging.durationYears).toBe(5);
    expect(RETENTION_CLASSES.legal_hold.durationYears).toBe(
      Number.POSITIVE_INFINITY
    );
  });

  it("validates class codes", () => {
    expect(isRetentionClass("clinical_record")).toBe(true);
    expect(isRetentionClass("accounting")).toBe(true);
    expect(isRetentionClass("unknown")).toBe(false);
  });

  it("returns duration and label for known classes", () => {
    expect(getRetentionDurationYears("clinical_record")).toBe(15);
    expect(getRetentionLabel("clinical_record")).toBe("Historia clínica");
    expect(getRetentionDurationYears("unknown")).toBeNull();
    expect(getRetentionLabel("unknown")).toBeNull();
  });
});

describe("calculateDisposalEligibilityDate", () => {
  it("adds years to trigger date", () => {
    const trigger = new Date("2020-01-15T00:00:00Z");
    const result = calculateDisposalEligibilityDate(trigger, "clinical_record");
    expect(result).toEqual(new Date("2035-01-15T00:00:00Z"));
  });

  it("returns null for legal hold", () => {
    const trigger = new Date("2020-01-15T00:00:00Z");
    const result = calculateDisposalEligibilityDate(trigger, "legal_hold");
    expect(result).toBeNull();
  });

  it("returns null for unknown class", () => {
    const trigger = new Date("2020-01-15T00:00:00Z");
    const result = calculateDisposalEligibilityDate(trigger, "unknown");
    expect(result).toBeNull();
  });
});

describe("isEligibleForDisposal", () => {
  it("returns true when date is in the past and no legal hold", () => {
    const past = new Date("2020-01-01T00:00:00Z");
    expect(isEligibleForDisposal(false, past)).toBe(true);
  });

  it("returns false when date is in the future", () => {
    const future = new Date("2099-01-01T00:00:00Z");
    expect(isEligibleForDisposal(false, future)).toBe(false);
  });

  it("returns false when legal hold is active", () => {
    const past = new Date("2020-01-01T00:00:00Z");
    expect(isEligibleForDisposal(true, past)).toBe(false);
  });

  it("returns false when date is null", () => {
    expect(isEligibleForDisposal(false, null)).toBe(false);
  });
});

describe("buildRetentionRecord", () => {
  it("builds a record with computed disposal date", () => {
    const record = buildRetentionRecord({
      entityId: "e1",
      entityType: "encounter",
      retentionClass: "clinical_record",
      triggerDate: new Date("2020-01-15T00:00:00Z"),
    });

    expect(record.entityId).toBe("e1");
    expect(record.entityType).toBe("encounter");
    expect(record.retentionClass).toBe("clinical_record");
    expect(record.disposalEligibilityDate).toEqual(
      new Date("2035-01-15T00:00:00Z")
    );
    expect(record.legalHoldFlag).toBe(false);
  });

  it("builds a record with legal hold", () => {
    const record = buildRetentionRecord({
      entityId: "e1",
      entityType: "encounter",
      retentionClass: "clinical_record",
      triggerDate: new Date("2020-01-15T00:00:00Z"),
      legalHoldFlag: true,
    });

    expect(record.legalHoldFlag).toBe(true);
  });
});

describe("default retention classes", () => {
  it("maps known entity types", () => {
    expect(getDefaultRetentionClass("clinical_document")).toBe(
      "clinical_record"
    );
    // `rips_export` se fue con el modulo: hoy cae en el defecto, que es lo
    // que debe pasar con una entidad que ya no existe.
    expect(getDefaultRetentionClass("rips_export")).toBe("clinical_record");
    expect(getDefaultRetentionClass("audit_event")).toBe("audit_trail");
  });

  it("defaults to clinical_record for unknown types", () => {
    expect(getDefaultRetentionClass("some_new_entity")).toBe("clinical_record");
  });

  it("has entries for all major entity types", () => {
    const expectedTypes: string[] = [
      "clinical_document",
      "encounter",
      "patient",
      "audit_event",
      "consent_record",
      "data_disclosure_authorization",
      "billing_item",
      "diagnostic_report",
      "service_request",
      "medication_order",
      "procedure_record",
      "observation",
      "diagnosis",
      "interconsultation",
      "incapacity_certificate",
      "attachment",
      "patient_document",
      "ihce_bundle",
    ];
    for (const type of expectedTypes) {
      const cls = DEFAULT_RETENTION_CLASS[type];
      if (!cls) {
        throw new Error(`Missing retention class for ${type}`);
      }
      expect(isRetentionClass(cls)).toBe(true);
    }
  });
});
