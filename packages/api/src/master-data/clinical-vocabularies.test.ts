import { describe, expect, test } from "bun:test";

import {
  canonicalUpssCode,
  defaultDiagnosisCertainty,
  isKnownAdmissionOrigin,
  isKnownDiagnosisCertainty,
  isKnownDoseUnit,
  isKnownPharmaceuticalForm,
  isKnownUpss,
  listAdmissionOrigins,
  listDiagnosisCertainties,
  loadClinicalVocabularies,
  parseClinicalVocabularies,
} from "./clinical-vocabularies";

const CODIGO_PALABRA = /^[A-Z][A-Z_]*$/;

const INVALID = /Vocabularios clinicos invalidos/;

describe("vocabularios clinicos propios", () => {
  /**
   * La razon de que existan. Antes el tipo de diagnóstico se validaba contra
   * `RIPSTipoDiagnosticoPrincipalVersion2`, que es la Resolución 2275 de
   * Colombia: un HIS peruano escribía en la historia un código de otro país.
   */
  test("se declaran como vocabulario interno, no como norma", () => {
    const catalog = loadClinicalVocabularies();
    expect(catalog.country).toBe("PE");
    expect(catalog.nature).toBe("OPERATIONAL_INTERNAL_NOT_REGULATORY");
  });

  /**
   * Un `01` en la historia clínica se lee como código MINSA. Una palabra, no.
   * Es la misma decisión que se tomó con el origen de reserva de una cita.
   */
  test("los códigos son palabras, nunca números", () => {
    const codes = [
      ...listDiagnosisCertainties().map((entry) => entry.code),
      ...listAdmissionOrigins().map((entry) => entry.code),
    ];
    expect(codes.length).toBeGreaterThan(5);
    for (const code of codes) {
      expect(code).toMatch(CODIGO_PALABRA);
    }
  });

  test("cada entrada dice de dónde sale y si alguien la revisó", () => {
    for (const entry of listDiagnosisCertainties()) {
      expect(entry.provenance.length).toBeGreaterThan(10);
      expect(["PROVISIONAL_REVIEW", "CONFIRMED"]).toContain(entry.code_status);
    }
  });

  test("la certeza diagnóstica cubre los tres grados de la práctica peruana", () => {
    const codes = listDiagnosisCertainties().map((entry) => entry.code);
    expect(codes).toEqual(["PRESUNTIVO", "DEFINITIVO", "REPETIDO"]);
    expect(defaultDiagnosisCertainty().code).toBe("PRESUNTIVO");
  });

  test("el origen de admisión habla de IPRESS, no de IPS", () => {
    const origins = listAdmissionOrigins().map((entry) => entry.display_name);
    expect(origins.join(" ")).toContain("IPRESS");
    expect(origins.join(" ")).not.toContain(" IPS");
  });

  test("reconoce lo declarado y rechaza lo demás", () => {
    expect(isKnownDiagnosisCertainty("definitivo")).toBe(true);
    expect(isKnownDiagnosisCertainty("01")).toBe(false);
    expect(isKnownAdmissionOrigin("TELEMEDICINA")).toBe(true);
    expect(isKnownAdmissionOrigin("DERIVADO_DE_EPS")).toBe(false);
  });
});

describe("invariantes del fichero", () => {
  const base = `
version: v0
country: PE
nature: OPERATIONAL_INTERNAL_NOT_REGULATORY
admission_origins:
  - { code: DEMANDA_ESPONTANEA, display_name: A, active: true,
      code_status: PROVISIONAL_REVIEW, provenance: vocabulario interno }
`;

  test("rechaza un código numérico, que se leería como oficial", () => {
    expect(() =>
      parseClinicalVocabularies(`${base}
diagnosis_certainties:
  - { code: "01", display_name: A, active: true, default_for_new_diagnosis: true,
      code_status: PROVISIONAL_REVIEW, provenance: vocabulario interno }
`)
    ).toThrow(INVALID);
  });

  test("exige exactamente una certeza por defecto", () => {
    expect(() =>
      parseClinicalVocabularies(`${base}
diagnosis_certainties:
  - { code: UNO, display_name: A, active: true, default_for_new_diagnosis: true,
      code_status: PROVISIONAL_REVIEW, provenance: vocabulario interno }
  - { code: DOS, display_name: B, active: true, default_for_new_diagnosis: true,
      code_status: PROVISIONAL_REVIEW, provenance: vocabulario interno }
`)
    ).toThrow(INVALID);
  });

  test("rechaza un vocabulario que se presente como normativo", () => {
    expect(() =>
      parseClinicalVocabularies(`
version: v0
country: PE
nature: MINSA_OFFICIAL
admission_origins:
  - { code: A_B, display_name: A, active: true,
      code_status: PROVISIONAL_REVIEW, provenance: x }
diagnosis_certainties:
  - { code: UNO, display_name: A, active: true, default_for_new_diagnosis: true,
      code_status: PROVISIONAL_REVIEW, provenance: x }
`)
    ).toThrow(INVALID);
  });
});

/**
 * Los tres vocabularios que se publicaban y no se hacian cumplir.
 *
 * Tenian `list*()` desde que sustituyeron a `FFM`, `UMM` y `Servicios` de
 * SISPRO, y les faltaba el `isKnown*()`: la pantalla ofrecia los codigos
 * correctos y la API aceptaba cualquier cosa. Por eso convivian en base
 * «Tableta», «tableta» y «tablet», y por eso `service_code` guardo `CON-EXT`
 * durante toda la vida del proyecto.
 */
describe("los vocabularios se hacen cumplir", () => {
  test("la forma farmaceutica se reconoce sin distinguir mayusculas", () => {
    expect(isKnownPharmaceuticalForm("TABLETA")).toBe(true);
    expect(isKnownPharmaceuticalForm("tableta")).toBe(true);
    expect(isKnownPharmaceuticalForm("Tableta")).toBe(true);
    // «tablet» es ingles y estaba en las fixtures de prueba.
    expect(isKnownPharmaceuticalForm("tablet")).toBe(false);
    expect(isKnownPharmaceuticalForm("")).toBe(false);
  });

  test("la unidad de dosis se reconoce sin distinguir mayusculas", () => {
    expect(isKnownDoseUnit("mg")).toBe(true);
    expect(isKnownDoseUnit("MG")).toBe(true);
    expect(isKnownDoseUnit("mL")).toBe(true);
    expect(isKnownDoseUnit("cucharadas")).toBe(false);
  });

  test("la UPSS reconoce el codigo canonico y no la abreviatura heredada", () => {
    expect(isKnownUpss("CONSULTA_EXTERNA")).toBe(true);
    expect(isKnownUpss("EMERGENCIA")).toBe(true);
    expect(isKnownUpss("DIAGNOSTICO_POR_IMAGENES")).toBe(true);
    expect(isKnownUpss("PATOLOGIA_CLINICA")).toBe(true);

    /*
      Las cuatro abreviaturas que escribia la siembra. No se parecen a nada del
      catalogo y **deben** fallar: normalizar mayusculas es una cosa y adivinar
      que `CON-EXT` queria decir `CONSULTA_EXTERNA` es otra muy distinta.
    */
    for (const heredado of ["CON-EXT", "URG-24H", "IMG-DX", "LAB-CLI"]) {
      expect(isKnownUpss(heredado)).toBe(false);
    }
  });

  test("«Urgencias» no es una UPSS peruana; «Emergencia» si", () => {
    expect(isKnownUpss("URGENCIAS")).toBe(false);
    expect(canonicalUpssCode("emergencia")).toBe("EMERGENCIA");
    expect(canonicalUpssCode("CON-EXT")).toBeNull();
  });
});
