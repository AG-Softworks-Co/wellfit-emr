/**
 * Facility / site catalog loader (v0).
 * YAML SSOT: `config/master-data/facilities.v0.yaml`
 *
 * The YAML is external input read from disk, so it is validated with Zod at
 * the boundary and the derived types come from the schema — same contract as
 * `@ibt-his-platform/env`. A malformed catalog fails loudly at load instead of
 * seeding a half-built site.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { YAML } from "bun";
import { z } from "zod";

const nonEmpty = z.string().min(1);

export const canonicalFacilitySchema = z.object({
  active: z.boolean(),
  address: nonEmpty.nullish(),
  aliases: z.array(nonEmpty).default([]),
  city: nonEmpty.nullish(),
  /**
   * Distrito UBIGEO de la sede, resuelto contra el padron del INEI.
   *
   * Seis digitos o nada. Antes la sede se sembraba con un municipio colombiano
   * cualquiera; una sede sin distrito es un hueco, una con el distrito de otro
   * pais es un dato falso.
   */
  ubigeo_district: z
    .string()
    .regex(/^\d{6}$/, "El distrito UBIGEO tiene seis digitos")
    .nullish(),
  complex_id: nonEmpty.nullish(),
  complex_name: nonEmpty.nullish(),
  country: nonEmpty.nullish(),
  display_name: nonEmpty,
  facility_id: nonEmpty,
  facility_type: nonEmpty,
  ipress_code: nonEmpty.nullish(),
  notes: nonEmpty.nullish(),
  official_name: nonEmpty,
  organization_ref: nonEmpty.nullish(),
  provenance: nonEmpty.nullish(),
  seed_default: z.boolean(),
  short_name: nonEmpty,
  site_code: nonEmpty,
  site_code_status: nonEmpty.nullish(),
});

export const facilitiesCatalogSchema = z.object({
  facilities: z
    .array(canonicalFacilitySchema)
    .min(1, "Catalog declares no facilities")
    .superRefine((facilities, ctx) => {
      assertUnique(facilities, "facility_id", ctx);
      assertUnique(facilities, "site_code", ctx);
    }),
  organization_demo: z
    .object({ name: nonEmpty, notes: nonEmpty.nullish() })
    .optional(),
  version: nonEmpty,
});

export type CanonicalFacility = z.infer<typeof canonicalFacilitySchema>;
export type FacilitiesCatalog = z.infer<typeof facilitiesCatalogSchema>;
export type FacilityType = CanonicalFacility["facility_type"];

/** Uniqueness is a catalog invariant: duplicates would seed colliding sites. */
function assertUnique(
  facilities: CanonicalFacility[],
  key: "facility_id" | "site_code",
  ctx: z.RefinementCtx
): void {
  const seen = new Set<string>();
  for (const [index, facility] of facilities.entries()) {
    const value = facility[key];
    if (seen.has(value)) {
      ctx.addIssue({
        code: "custom",
        message: `Duplicate ${key} '${value}'`,
        path: [index, key],
      });
    }
    seen.add(value);
  }
}

const CATALOG_PATH = join(
  import.meta.dir,
  "../../../../config/master-data/facilities.v0.yaml"
);

let cached: FacilitiesCatalog | null = null;

/** Pure parse + validate, split from file IO so it is directly testable. */
export function parseFacilitiesCatalog(text: string): FacilitiesCatalog {
  const result = facilitiesCatalogSchema.safeParse(YAML.parse(text));
  if (!result.success) {
    throw new Error(
      `Invalid facilities catalog: ${z.prettifyError(result.error)}`
    );
  }
  return result.data;
}

export function loadFacilitiesCatalog(): FacilitiesCatalog {
  if (cached) {
    return cached;
  }
  cached = parseFacilitiesCatalog(readFileSync(CATALOG_PATH, "utf8"));
  return cached;
}

/** Test helper — clears memoized catalog. */
export function resetFacilitiesCatalogCache(): void {
  cached = null;
}

export function listCanonicalFacilities(): CanonicalFacility[] {
  return loadFacilitiesCatalog().facilities.filter((f) => f.active);
}

export function listSeedDefaultFacilities(): CanonicalFacility[] {
  return listCanonicalFacilities().filter((f) => f.seed_default);
}

export function getFacilityById(
  facilityId: string
): CanonicalFacility | undefined {
  return loadFacilitiesCatalog().facilities.find(
    (f) => f.facility_id === facilityId
  );
}

/**
 * Seed facility resolved by explicit `facility_id` — never by catalog order.
 * Throws when the id is absent or not marked `seed_default`, so a reordered or
 * trimmed YAML fails loudly instead of silently seeding a different site.
 */
export function requireSeedFacility(facilityId: string): CanonicalFacility {
  const facility = getFacilityById(facilityId);
  if (!facility) {
    throw new Error(
      `facilities.v0.yaml is missing required facility '${facilityId}'`
    );
  }
  if (!facility.seed_default) {
    throw new Error(
      `Facility '${facilityId}' is not marked seed_default in facilities.v0.yaml`
    );
  }
  return facility;
}

export function getFacilityBySiteCode(
  siteCode: string
): CanonicalFacility | undefined {
  return loadFacilitiesCatalog().facilities.find(
    (f) => f.site_code === siteCode
  );
}

export function resolveFacilityLabel(
  nameOrAlias: string
): CanonicalFacility | undefined {
  const needle = nameOrAlias.trim().toLowerCase();
  return loadFacilitiesCatalog().facilities.find((f) => {
    if (f.official_name.toLowerCase() === needle) {
      return true;
    }
    if (f.display_name.toLowerCase() === needle) {
      return true;
    }
    if (f.short_name.toLowerCase() === needle) {
      return true;
    }
    if (f.site_code.toLowerCase() === needle) {
      return true;
    }
    return f.aliases.some((a) => a.toLowerCase() === needle);
  });
}

export function demoOrganizationName(): string {
  return (
    loadFacilitiesCatalog().organization_demo?.name ??
    "Complejo Guillermo Kaelin"
  );
}
