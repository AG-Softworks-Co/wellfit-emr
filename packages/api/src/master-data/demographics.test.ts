import { describe, expect, test } from "bun:test";

import {
  defaultFinancingScheme,
  isKnownProfessionalRegistry,
  isKnownResidenceZone,
  isKnownSex,
  isKnownUbigeo,
  listFinancingSchemes,
  listProfessionalRegistries,
  listResidenceZones,
  listReturnReasons,
  listSexes,
  listUbigeoDepartments,
  listUbigeoDistricts,
  listUbigeoProvinces,
  parseDemographicsCatalog,
  parseReturnReasonsCatalog,
  parseUbigeoCatalog,
  resetDemographicsCatalogCache,
  ubigeoIngestionStatus,
} from "./demographics";

const INVALID_DEMOGRAPHICS = /Catalogo demografico invalido/;
const INVALID_UBIGEO = /Catalogo UBIGEO invalido/;
const TWO_DIGITS = /^\d{2}$/;
const FORBIDDEN_CAUSE = /Causal administrativa prohibida/;

describe("financiamiento peruano", () => {
  test("modela el sistema peruano, no el regimen colombiano", () => {
    resetDemographicsCatalogCache();
    const codes = listFinancingSchemes().map((s) => s.code);

    expect(codes).toContain("SIS");
    expect(codes).toContain("ESSALUD");
    expect(codes).toContain("EPS");
    expect(codes).toContain("PARTICULAR");
    // «Contributivo» y «subsidiado» son categorias colombianas.
    expect(codes).not.toContain("CONTRIBUTIVO");
    expect(codes).not.toContain("SUBSIDIADO");
  });

  test("por defecto no presume una cobertura que nadie verifico", () => {
    expect(defaultFinancingScheme().code).toBe("PARTICULAR");
  });

  test("ningun codigo oficial de SUSALUD se da por confirmado", () => {
    for (const scheme of listFinancingSchemes()) {
      expect(scheme.official_code ?? null).toBeNull();
      expect(scheme.code_status).toBe("PROVISIONAL_REVIEW");
    }
  });
});

describe("sexo y zona de residencia", () => {
  test("acepta los codigos canonicos y rechaza los ajenos", () => {
    expect(
      listSexes()
        .map((s) => s.code)
        .sort()
    ).toEqual(["F", "I", "M"]);
    expect(isKnownSex("m")).toBe(true);
    expect(isKnownSex("9")).toBe(false);
  });

  test("la zona incluye urbano marginal, de uso corriente en Peru", () => {
    const codes = listResidenceZones().map((z) => z.code);
    expect(codes).toContain("URBANO_MARGINAL");
    expect(isKnownResidenceZone("rural")).toBe(true);
    expect(isKnownResidenceZone("02")).toBe(false);
  });
});

describe("geografia UBIGEO", () => {
  test("son los 25 departamentos del Peru, no los 33 de Colombia", () => {
    const departments = listUbigeoDepartments();
    expect(departments).toHaveLength(25);

    const names = departments.map((d) => d.name);
    expect(names).toContain("Lima");
    expect(names).toContain("Callao");
    expect(names).toContain("Cusco");
    expect(names).not.toContain("Antioquia");
    expect(names).not.toContain("Bogotá, D.C.");
  });

  test("los codigos de departamento son de dos digitos", () => {
    for (const department of listUbigeoDepartments()) {
      expect(department.code).toMatch(TWO_DIGITS);
    }
  });

  /**
   * El padron del INEI, ingerido. GAP-GEO-001 cerrado: el selector de distrito
   * dejo de estar vacio a proposito porque ya hay de donde llenarlo.
   */
  test("la ingesta llega hasta el distrito", () => {
    const status = ubigeoIngestionStatus();
    expect(status.departments).toBe(25);
    expect(status.provinces).toBe(196);
    expect(status.districts).toBe(1891);
    expect(status.resolvableLevel).toBe("district");
  });

  test("un UBIGEO se comprueba en los tres niveles", () => {
    expect(isKnownUbigeo("15")).toBe(true);
    expect(isKnownUbigeo("1501")).toBe(true);
    expect(isKnownUbigeo("150122")).toBe(true);
    expect(isKnownUbigeo("99")).toBe(false);
    expect(isKnownUbigeo("999999")).toBe(false);
    // Cinco digitos no es ningun nivel del UBIGEO.
    expect(isKnownUbigeo("15010")).toBe(false);
  });

  /**
   * El padron viene en mayusculas y sin tildes. La tilde es una capa de
   * presentacion declarada aparte, y solo para los 25 departamentos: si se
   * colara al dato, el sistema tendria dos grafias del mismo departamento.
   */
  test("el departamento se muestra con tilde; el distrito, como lo publica el INEI", () => {
    const ancash = listUbigeoDepartments().find((d) => d.code === "02");
    expect(ancash?.name).toBe("Áncash");

    const provinces = listUbigeoProvinces("15");
    expect(provinces.length).toBeGreaterThan(5);
    expect(provinces.every((p) => p.department_code === "15")).toBe(true);

    const lima = listUbigeoDistricts("1501");
    expect(lima).toHaveLength(43);
    expect(lima.map((d) => d.name)).toContain("MIRAFLORES");
  });

  test("cada distrito cuelga de una provincia que existe", () => {
    const provinces = new Set(listUbigeoProvinces().map((p) => p.code));
    const huerfanos = listUbigeoDistricts().filter(
      (d) => !provinces.has(d.province_code)
    );
    expect(huerfanos).toHaveLength(0);
  });
});

describe("invariantes de los catalogos", () => {
  test("exige exactamente un financiamiento por defecto", () => {
    const yaml = `
version: v0
country: PE
legal_validity_note: REVIEW
sexes: [{ code: M, display_name: Masculino, active: true }]
residence_zones: [{ code: URBANO, display_name: Urbano, active: true }]
financing_schemes:
  - { code: SIS, display_name: A, short_name: A, financier: SIS, kind: public,
      active: true, default_for_new_patient: true, code_status: PROVISIONAL_REVIEW, provenance: x }
  - { code: EPS, display_name: B, short_name: B, financier: EPS, kind: private_insurance,
      active: true, default_for_new_patient: true, code_status: PROVISIONAL_REVIEW, provenance: x }
`;
    expect(() => parseDemographicsCatalog(yaml)).toThrow(INVALID_DEMOGRAPHICS);
  });

  test("rechaza un catalogo demografico que no sea de Peru", () => {
    const yaml = `
version: v0
country: CO
legal_validity_note: REVIEW
sexes: [{ code: M, display_name: Masculino, active: true }]
residence_zones: [{ code: URBANO, display_name: Urbano, active: true }]
financing_schemes:
  - { code: SIS, display_name: A, short_name: A, financier: SIS, kind: public,
      active: true, default_for_new_patient: true, code_status: PROVISIONAL_REVIEW, provenance: x }
`;
    expect(() => parseDemographicsCatalog(yaml)).toThrow(INVALID_DEMOGRAPHICS);
  });

  /**
   * El YAML ya no lleva el padron —lo lleva `resources/peru/`— pero sigue
   * llevando los nombres de pantalla, y esos van indexados por codigo de
   * departamento. Una clave que no sea de dos digitos no corresponde a ningun
   * departamento y su nombre no se aplicaria nunca: fallaria en silencio.
   */
  test("rechaza un nombre de pantalla cuya clave no es un departamento", () => {
    const yaml = `
version: v0
country: PE
authority: INEI
code_format: DD
legal_validity_note: REVIEW
levels:
  department: { status: COMPLETE }
  province: { status: COMPLETE }
  district: { status: COMPLETE }
display_names:
  "150": Lima
`;
    expect(() => parseUbigeoCatalog(yaml)).toThrow(INVALID_UBIGEO);
  });
});

describe("colegios profesionales (reemplazan a RETHUS)", () => {
  test("modela colegios peruanos, no el registro unico colombiano", () => {
    const codes = listProfessionalRegistries().map((r) => r.code);
    expect(codes).toContain("CMP");
    expect(codes).toContain("CEP");
    expect(codes).toContain("COP_OBSTETRAS");
    expect(codes).toContain("CTMP");
    expect(codes).not.toContain("RETHUS");
  });

  test("separa el Colegio de Obstetras del Odontologico pese a compartir sigla", () => {
    const obstetras = listProfessionalRegistries().find(
      (r) => r.code === "COP_OBSTETRAS"
    );
    const odontologos = listProfessionalRegistries().find(
      (r) => r.code === "COP"
    );
    // Ambos usan «COP» de cara al usuario; el codigo interno los distingue para
    // que una migracion no los mezcle.
    expect(obstetras?.number_label).toBe("COP");
    expect(odontologos?.number_label).toBe("COP");
    expect(obstetras?.profession).toBe("Obstetra");
    expect(odontologos?.profession).toBe("Cirujano dentista");
  });

  test("acepta la colegiatura heredada para no perder datos migrados", () => {
    expect(isKnownProfessionalRegistry("CMP")).toBe(true);
    expect(isKnownProfessionalRegistry("RETHUS_LEGACY")).toBe(true);
    expect(isKnownProfessionalRegistry("INVENTADO")).toBe(false);
  });

  test("ninguna colegiatura se verifica automaticamente todavia", () => {
    for (const registry of listProfessionalRegistries()) {
      expect(registry.verification).toBe("NOT_AUTOMATED");
    }
  });
});

describe("motivos de devolución (R—03)", () => {
  test("el catálogo real no contiene causal administrativa", () => {
    const codes = listReturnReasons().map((r) => r.code);
    expect(codes).toContain("SUSPENSION_MEDICA");
    expect(codes).toContain("REACCION_ADVERSA");
    expect(codes).not.toContain("REAGENDAMIENTO");
    expect(codes).not.toContain("CAMBIO_DE_CITA");
  });

  test("el esquema rechaza el catálogo si alguien añade «reagendamiento»", () => {
    // La regla vive en el dato: no basta con el comentario del YAML.
    const yaml = `
version: v0
country: PE
rule_ref: R-03
policy: NO_ADMINISTRATIVE_CAUSE
reasons:
  - { code: REAGENDAMIENTO, display_name: Reagendamiento, description: x,
      requires_note: false, default_destination: restock, wasteful: false, active: true }
`;
    expect(() => parseReturnReasonsCatalog(yaml)).toThrow(FORBIDDEN_CAUSE);
  });

  test("también lo rechaza si el código es limpio pero el nombre no", () => {
    const yaml = `
version: v0
country: PE
rule_ref: R-03
policy: NO_ADMINISTRATIVE_CAUSE
reasons:
  - { code: OTRO_MOTIVO, display_name: "Cambio de cita del paciente", description: x,
      requires_note: false, default_destination: restock, wasteful: false, active: true }
`;
    expect(() => parseReturnReasonsCatalog(yaml)).toThrow(FORBIDDEN_CAUSE);
  });

  test("solo tres motivos terminan en destrucción", () => {
    const wasteful = listReturnReasons().filter((r) => r.wasteful);
    expect(wasteful.map((r) => r.code).sort()).toEqual([
      "DETERIORO_O_VENCIMIENTO",
      "REACCION_ADVERSA",
    ]);
  });
});
