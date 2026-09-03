import { describe, expect, test } from "bun:test";

import {
  defaultPatientDocumentType,
  getDocumentType,
  isKnownDocumentType,
  listDocumentTypes,
  listDocumentTypesFor,
  parseDocumentTypesCatalog,
  resetDocumentTypesCatalogCache,
  validateDocumentNumber,
} from "./document-types";

const INVALID_CATALOG = /Catalogo de tipos de documento invalido/;

describe("catalogo canonico de tipos de documento (PER-ID-001)", () => {
  test("carga el catalogo peruano, no el colombiano", () => {
    resetDocumentTypesCatalogCache();
    const codes = listDocumentTypes().map((t) => t.code);

    expect(codes).toContain("DNI");
    expect(codes).toContain("CE");
    expect(codes).toContain("PAS");
    // Los codigos colombianos heredados no deben estar en el canon.
    expect(codes).not.toContain("CC");
    expect(codes).not.toContain("TI");
    expect(codes).not.toContain("RC");
  });

  test("el DNI es el documento por defecto al registrar un paciente", () => {
    expect(defaultPatientDocumentType().code).toBe("DNI");
  });

  test("ningun codigo oficial de MINSA se da por confirmado", () => {
    // El corpus prohibe inventar texto normativo: mientras no haya fuente,
    // `minsa_code` queda nulo y el estado lo declara.
    for (const type of listDocumentTypes()) {
      expect(type.minsa_code ?? null).toBeNull();
      expect(type.code_status).toBe("PROVISIONAL_REVIEW");
      expect(type.provenance.length).toBeGreaterThan(0);
    }
  });

  test("el certificado de nacido vivo permite registrar a un recien nacido", () => {
    const cnv = getDocumentType("CNV");
    expect(cnv?.applies_to).toContain("patient");
    expect(cnv?.applies_to).not.toContain("practitioner");
  });

  test("separa los documentos de paciente de los de profesional", () => {
    const practitionerCodes = listDocumentTypesFor("practitioner").map(
      (t) => t.code
    );
    expect(practitionerCodes).toContain("DNI");
    expect(practitionerCodes).not.toContain("CNV");
    expect(practitionerCodes).not.toContain("SIN_DOCUMENTO");
  });

  test("resuelve el codigo sin distinguir mayusculas", () => {
    expect(getDocumentType("dni")?.code).toBe("DNI");
    expect(isKnownDocumentType(" CE ")).toBe(true);
    expect(isKnownDocumentType("CC")).toBe(false);
  });
});

describe("validacion del numero de documento", () => {
  test("el DNI exige ocho digitos", () => {
    expect(validateDocumentNumber("DNI", "70123456")).toBeNull();
    expect(validateDocumentNumber("DNI", "701234")?.code).toBe(
      "NUMBER_TOO_SHORT"
    );
    expect(validateDocumentNumber("DNI", "7012345678")?.code).toBe(
      "NUMBER_TOO_LONG"
    );
    expect(validateDocumentNumber("DNI", "7012345A")?.code).toBe(
      "NUMBER_NOT_NUMERIC"
    );
  });

  test("no inventa formato para documentos extranjeros", () => {
    // El catalogo no fija longitud ni tipo para pasaporte porque depende del
    // pais emisor; rechazarlo por formato seria inventar la regla.
    expect(validateDocumentNumber("PAS", "X1234567B")).toBeNull();
    expect(validateDocumentNumber("CE", "001234567890")).toBeNull();
  });

  test("«sin documento» no admite numero", () => {
    expect(validateDocumentNumber("SIN_DOCUMENTO", "")).toBeNull();
    expect(validateDocumentNumber("SIN_DOCUMENTO", "70123456")?.code).toBe(
      "NUMBER_NOT_ALLOWED"
    );
  });

  test("un tipo desconocido se rechaza en vez de pasar", () => {
    expect(validateDocumentNumber("CC", "1050000001")?.code).toBe(
      "UNKNOWN_DOCUMENT_TYPE"
    );
  });

  test("exige numero cuando el tipo lo requiere", () => {
    expect(validateDocumentNumber("DNI", "  ")?.code).toBe("NUMBER_REQUIRED");
  });
});

describe("invariantes del catalogo", () => {
  test("rechaza codigos duplicados", () => {
    const yaml = `
version: v0
country: PE
legal_validity_note: REVIEW
requirement_ref: PER-ID-001
document_types:
  - { code: DNI, display_name: A, short_name: A, applies_to: [patient],
      nationality_scope: national, numeric_only: true, active: true,
      default_for_new_patient: true, code_status: PROVISIONAL_REVIEW, provenance: x }
  - { code: DNI, display_name: B, short_name: B, applies_to: [patient],
      nationality_scope: national, numeric_only: true, active: true,
      default_for_new_patient: false, code_status: PROVISIONAL_REVIEW, provenance: x }
`;
    expect(() => parseDocumentTypesCatalog(yaml)).toThrow(INVALID_CATALOG);
  });

  test("exige exactamente un documento por defecto", () => {
    const yaml = `
version: v0
country: PE
legal_validity_note: REVIEW
requirement_ref: PER-ID-001
document_types:
  - { code: DNI, display_name: A, short_name: A, applies_to: [patient],
      nationality_scope: national, numeric_only: true, active: true,
      default_for_new_patient: true, code_status: PROVISIONAL_REVIEW, provenance: x }
  - { code: CE, display_name: B, short_name: B, applies_to: [patient],
      nationality_scope: foreign, numeric_only: false, active: true,
      default_for_new_patient: true, code_status: PROVISIONAL_REVIEW, provenance: x }
`;
    expect(() => parseDocumentTypesCatalog(yaml)).toThrow(INVALID_CATALOG);
  });

  test("rechaza un catalogo que no sea de Peru", () => {
    const yaml = `
version: v0
country: CO
legal_validity_note: REVIEW
requirement_ref: PER-ID-001
document_types:
  - { code: CC, display_name: A, short_name: A, applies_to: [patient],
      nationality_scope: national, numeric_only: true, active: true,
      default_for_new_patient: true, code_status: PROVISIONAL_REVIEW, provenance: x }
`;
    expect(() => parseDocumentTypesCatalog(yaml)).toThrow(INVALID_CATALOG);
  });
});
