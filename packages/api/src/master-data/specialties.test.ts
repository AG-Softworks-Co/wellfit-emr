/**
 * Lo que estas pruebas defienden no es que el catalogo cargue: es que no
 * vuelvan a mezclarse cuatro conceptos en uno.
 *
 * La lista anterior tenia dieciocho entradas y tres ejes revueltos —
 * especialidades, profesiones y una UPSS— sin que nada lo impidiera. Si alguien
 * añade «Enfermeria» como especialidad, aqui es donde se entera.
 */

import { describe, expect, test } from "bun:test";

const DUPLICADA = /duplicada/;

import { isKnownUpss, listServiceUnitKinds } from "./clinical-vocabularies";
import { listProfessionalTypes } from "./role-profile";
import {
  getSpecialtyByCode,
  isKnownSpecialty,
  listSpecialties,
  listSpecialtiesForProfession,
  loadSpecialtiesCatalog,
  parseSpecialtiesCatalog,
  specialtyIntegrityErrors,
  specialtyNameForCode,
} from "./specialties";

describe("catalogo de especialidades", () => {
  test("carga y declara su naturaleza no regulatoria", () => {
    const catalog = loadSpecialtiesCatalog();
    expect(catalog.nature).toBe("OPERATIONAL_INTERNAL_NOT_REGULATORY");
    expect(catalog.country).toBe("PE");
    expect(listSpecialties().length).toBeGreaterThan(0);
  });

  test("ninguna especialidad se presenta como confirmada", () => {
    /*
      No hay padron maquina del CMP/RNE que se haya podido obtener. Mientras no
      lo haya, marcar una entrada como CONFIRMED seria afirmar una conformidad
      normativa que nadie ha comprobado.
    */
    for (const entry of listSpecialties()) {
      expect(entry.code_status).toBe("PROVISIONAL_REVIEW");
    }
  });

  test("cada especialidad apunta a una profesion que existe", () => {
    expect(specialtyIntegrityErrors()).toEqual([]);
  });

  test("resuelve el nombre de un codigo, y no inventa el de uno que no existe", () => {
    expect(specialtyNameForCode("PEDIAT")).toBe("Pediatría");
    expect(specialtyNameForCode("NO-EXISTE")).toBeNull();
    expect(specialtyNameForCode(null)).toBeNull();
  });
});

describe("los cuatro ejes no se mezclan", () => {
  test("ninguna PROFESION figura como especialidad", () => {
    /*
      `ENFERM`, `PSICOL`, `NUTRIC`, `FISIOT` y `ODONTO` estaban en la lista
      anterior como si fueran especialidades. Son profesiones: su sitio es
      `professional-types.v0.yaml`.
    */
    const professionNames = new Set(
      listProfessionalTypes().map((type) =>
        type.display_name.toLocaleLowerCase("es")
      )
    );
    for (const specialty of listSpecialties()) {
      expect(
        professionNames.has(specialty.display_name.toLocaleLowerCase("es"))
      ).toBe(false);
    }
    for (const retired of ["ENFERM", "PSICOL", "NUTRIC", "FISIOT", "ODONTO"]) {
      expect(isKnownSpecialty(retired)).toBe(false);
    }
  });

  test("ninguna UPSS figura como especialidad, ni al reves", () => {
    /*
      `URGENC` («Urgencias») era las dos cosas a la vez: el termino colombiano
      del servicio, metido en la lista de especialidades. La especialidad existe
      —`MEDEME`— pero es otra cosa y tiene otro codigo.
    */
    expect(isKnownSpecialty("URGENC")).toBe(false);
    for (const upss of listServiceUnitKinds()) {
      expect(isKnownSpecialty(upss.code)).toBe(false);
    }
    for (const specialty of listSpecialties()) {
      expect(isKnownUpss(specialty.code)).toBe(false);
    }
  });

  test("la especialidad de emergencias no es la UPSS de emergencia", () => {
    expect(isKnownSpecialty("MEDEME")).toBe(true);
    expect(isKnownUpss("MEDEME")).toBe(false);
    expect(isKnownUpss("EMERGENCIA")).toBe(true);
    expect(isKnownSpecialty("EMERGENCIA")).toBe(false);
  });

  test("una especialidad de psicologia no cuelga de la medicina", () => {
    expect(getSpecialtyByCode("PSICLI")?.profession).toBe("psychologist");
    expect(getSpecialtyByCode("CARDIO")?.profession).toBe("physician");

    const forNurses = listSpecialtiesForProfession("nurse");
    expect(forNurses).toEqual([]);
    expect(
      listSpecialtiesForProfession("physician").some(
        (entry) => entry.code === "PSICLI"
      )
    ).toBe(false);
  });
});

describe("el catalogo se defiende de si mismo", () => {
  test("rechaza un codigo numerico", () => {
    /*
      La misma regla que en el resto de vocabularios internos: un «01» se lee
      como codigo oficial de alguien, y estos no lo son.
    */
    expect(() =>
      parseSpecialtiesCatalog(`
version: v0
country: PE
nature: OPERATIONAL_INTERNAL_NOT_REGULATORY
source: prueba
source_version: prueba
specialties:
  - { code: "01", display_name: Cardiologia, profession: physician, code_status: PROVISIONAL_REVIEW, active: true }
`)
    ).toThrow();
  });

  test("rechaza una especialidad duplicada", () => {
    expect(() =>
      parseSpecialtiesCatalog(`
version: v0
country: PE
nature: OPERATIONAL_INTERNAL_NOT_REGULATORY
source: prueba
source_version: prueba
specialties:
  - { code: CARDIO, display_name: Cardiologia, profession: physician, code_status: PROVISIONAL_REVIEW, active: true }
  - { code: CARDIO, display_name: Otra, profession: physician, code_status: PROVISIONAL_REVIEW, active: true }
`)
    ).toThrow(DUPLICADA);
  });

  test("rechaza declararse normativo", () => {
    expect(() =>
      parseSpecialtiesCatalog(`
version: v0
country: PE
nature: OFICIAL_MINSA
source: prueba
source_version: prueba
specialties:
  - { code: CARDIO, display_name: Cardiologia, profession: physician, code_status: PROVISIONAL_REVIEW, active: true }
`)
    ).toThrow();
  });
});
