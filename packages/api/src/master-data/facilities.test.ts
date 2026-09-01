import { describe, expect, test } from "bun:test";

import {
  getFacilityById,
  getFacilityBySiteCode,
  listCanonicalFacilities,
  listSeedDefaultFacilities,
  loadFacilitiesCatalog,
  parseFacilitiesCatalog,
  requireSeedFacility,
  resetFacilitiesCatalogCache,
  resolveFacilityLabel,
} from "./facilities";

const MISSING_FACILITY = /missing required/;
const NOT_SEED_DEFAULT = /not marked seed_default/;
const DUPLICATE_SITE_CODE = /Duplicate site_code/;
const INVALID_CATALOG = /Invalid facilities catalog/;

describe("facilities master-data catalog", () => {
  test("loads YAML with unique facility_id and site_code", () => {
    resetFacilitiesCatalogCache();
    const catalog = loadFacilitiesCatalog();
    expect(catalog.version).toBe("v0");
    const ids = catalog.facilities.map((f) => f.facility_id);
    const codes = catalog.facilities.map((f) => f.site_code);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(codes).size).toBe(codes.length);
  });

  test("seed defaults are Kaelin HGK + PKL", () => {
    const seeded = listSeedDefaultFacilities();
    expect(seeded.map((f) => f.facility_id)).toEqual(["HGK", "PKL"]);
    expect(seeded[0]?.official_name).toBe(
      "Hospital Guillermo Kaelin de la Fuente"
    );
    expect(seeded[1]?.official_name).toBe(
      "Policlínico Guillermo Kaelin de la Fuente"
    );
  });

  test("Barton is catalogued but not seed_default", () => {
    const barton = getFacilityById("HBT");
    expect(barton?.official_name).toBe(
      "Hospital Alberto Leonardo Barton Thompson"
    );
    expect(barton?.seed_default).toBe(false);
    expect(barton?.ipress_code).toBe("00018319");
    expect(barton?.site_code_status).toBe("PROVISIONAL_REVIEW");
  });

  test("resolves aliases without inventing facilities", () => {
    expect(resolveFacilityLabel("Hospital Guillermo Kaelin")?.facility_id).toBe(
      "HGK"
    );
    expect(resolveFacilityLabel("Hospital Barton")?.facility_id).toBe("HBT");
    expect(resolveFacilityLabel("Hospital inventado")).toBeUndefined();
    expect(getFacilityBySiteCode("PKL")?.short_name).toBe("Policlínico Kaelin");
  });

  test("requireSeedFacility resolves by id, not by catalog order", () => {
    expect(requireSeedFacility("HGK").site_code).toBe("HGK");
    expect(requireSeedFacility("PKL").site_code).toBe("PKL");
  });

  test("requireSeedFacility rejects unknown or non-seed facilities", () => {
    expect(() => requireSeedFacility("NOPE")).toThrow(MISSING_FACILITY);
    // Barton is catalogued but seed_default: false.
    expect(() => requireSeedFacility("HBT")).toThrow(NOT_SEED_DEFAULT);
  });

  test("active facilities include Kaelin + Barton", () => {
    expect(
      listCanonicalFacilities()
        .map((f) => f.facility_id)
        .sort()
    ).toEqual(["HBT", "HGK", "PKL"]);
  });

  test("rejects a catalog with duplicate site_code", () => {
    const yaml = `
version: v0
facilities:
  - { facility_id: A, official_name: A, display_name: A, short_name: A,
      site_code: DUP, facility_type: hospital, active: true, seed_default: true }
  - { facility_id: B, official_name: B, display_name: B, short_name: B,
      site_code: DUP, facility_type: hospital, active: true, seed_default: true }
`;
    expect(() => parseFacilitiesCatalog(yaml)).toThrow(DUPLICATE_SITE_CODE);
  });

  test("rejects a facility missing its official_name", () => {
    const yaml = `
version: v0
facilities:
  - { facility_id: A, display_name: A, short_name: A, site_code: A,
      facility_type: hospital, active: true, seed_default: true }
`;
    expect(() => parseFacilitiesCatalog(yaml)).toThrow(INVALID_CATALOG);
  });

  test("rejects an empty catalog instead of seeding nothing", () => {
    const yaml = "version: v0\nfacilities: []\n";
    expect(() => parseFacilitiesCatalog(yaml)).toThrow(INVALID_CATALOG);
  });
});
