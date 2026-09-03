/**
 * Catalogos demograficos, de financiamiento y geograficos (v0) — Peru.
 *
 * SSOT YAML:
 *   `config/master-data/patient-demographics.v0.yaml`  (sexo, zona, financiamiento)
 *   `config/master-data/ubigeo.v0.yaml`                (geografia)
 *
 * Reemplazan las tablas SISPRO que la admision consultaba (`Sexo`,
 * `ZonaVersion2`, `RIPSTipoUsuarioVersion2`, `Municipio`) y el mapa DIVIPOLA de
 * departamentos colombianos. Validados con Zod en el borde, igual que
 * `./document-types`, `./facilities` y `./role-profile`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { YAML } from "bun";
import { z } from "zod";

const nonEmpty = z.string().min(1);

const codedEntrySchema = z.object({
  active: z.boolean(),
  code: nonEmpty,
  display_name: nonEmpty,
  notes: nonEmpty.nullish(),
});

export const financingSchemeSchema = z.object({
  active: z.boolean(),
  code: nonEmpty,
  code_status: nonEmpty,
  default_for_new_patient: z.boolean(),
  display_name: nonEmpty,
  financier: nonEmpty,
  kind: z.enum([
    "public",
    "social_security",
    "private_insurance",
    "out_of_pocket",
  ]),
  official_code: nonEmpty.nullish(),
  provenance: nonEmpty,
  short_name: nonEmpty,
});

export const demographicsCatalogSchema = z.object({
  country: z.literal("PE"),
  financing_schemes: z
    .array(financingSchemeSchema)
    .min(1)
    .superRefine((schemes, ctx) => {
      const defaults = schemes.filter((s) => s.default_for_new_patient);
      if (defaults.length !== 1) {
        ctx.addIssue({
          code: "custom",
          message: `Debe haber exactamente un default_for_new_patient; hay ${defaults.length}`,
          path: [],
        });
      }
    }),
  legal_validity_note: nonEmpty,
  residence_zones: z.array(codedEntrySchema).min(1),
  sexes: z.array(codedEntrySchema).min(1),
  version: nonEmpty,
});

const ubigeoEntrySchema = z.object({
  code: nonEmpty,
  name: nonEmpty,
  note: nonEmpty.nullish(),
});

const ubigeoLevelSchema = z.object({
  gap: nonEmpty.nullish(),
  source: nonEmpty.nullish(),
  status: z.enum(["COMPLETE", "PENDING_INEI_INGESTION"]),
});

export const ubigeoCatalogSchema = z.object({
  authority: nonEmpty,
  code_format: nonEmpty,
  country: z.literal("PE"),
  departments: z
    .array(
      ubigeoEntrySchema.extend({
        code: z
          .string()
          .regex(/^\d{2}$/, "El codigo de departamento tiene dos digitos"),
      })
    )
    .min(1),
  districts: z
    .array(
      ubigeoEntrySchema.extend({
        code: z
          .string()
          .regex(/^\d{6}$/, "El codigo de distrito tiene seis digitos"),
        province_code: z.string().regex(/^\d{4}$/),
      })
    )
    .default([]),
  legal_validity_note: nonEmpty,
  levels: z.object({
    department: ubigeoLevelSchema,
    district: ubigeoLevelSchema,
    province: ubigeoLevelSchema,
  }),
  provinces: z
    .array(
      ubigeoEntrySchema.extend({
        code: z
          .string()
          .regex(/^\d{4}$/, "El codigo de provincia tiene cuatro digitos"),
        department_code: z.string().regex(/^\d{2}$/),
      })
    )
    .default([]),
  version: nonEmpty,
});

export type FinancingScheme = z.infer<typeof financingSchemeSchema>;
export type DemographicsCatalog = z.infer<typeof demographicsCatalogSchema>;
export type UbigeoCatalog = z.infer<typeof ubigeoCatalogSchema>;
export type UbigeoDepartment = UbigeoCatalog["departments"][number];
export type UbigeoProvince = UbigeoCatalog["provinces"][number];
export type UbigeoDistrict = UbigeoCatalog["districts"][number];

const CONFIG_DIR = join(import.meta.dir, "../../../../config/master-data");

let demographicsCache: DemographicsCatalog | null = null;
let ubigeoCache: UbigeoCatalog | null = null;

/** Parseo puro, separado del IO para poder probar los fallos. */
export function parseDemographicsCatalog(text: string): DemographicsCatalog {
  const result = demographicsCatalogSchema.safeParse(YAML.parse(text));
  if (!result.success) {
    throw new Error(
      `Catalogo demografico invalido: ${z.prettifyError(result.error)}`
    );
  }
  return result.data;
}

export function parseUbigeoCatalog(text: string): UbigeoCatalog {
  const result = ubigeoCatalogSchema.safeParse(YAML.parse(text));
  if (!result.success) {
    throw new Error(
      `Catalogo UBIGEO invalido: ${z.prettifyError(result.error)}`
    );
  }
  return result.data;
}

export function loadDemographicsCatalog(): DemographicsCatalog {
  if (demographicsCache) {
    return demographicsCache;
  }
  demographicsCache = parseDemographicsCatalog(
    readFileSync(join(CONFIG_DIR, "patient-demographics.v0.yaml"), "utf8")
  );
  return demographicsCache;
}

export function loadUbigeoCatalog(): UbigeoCatalog {
  if (ubigeoCache) {
    return ubigeoCache;
  }
  ubigeoCache = parseUbigeoCatalog(
    readFileSync(join(CONFIG_DIR, "ubigeo.v0.yaml"), "utf8")
  );
  return ubigeoCache;
}

/** Helper de test — limpia ambos catalogos memoizados. */
export function resetDemographicsCatalogCache(): void {
  demographicsCache = null;
  ubigeoCache = null;
}

export function listSexes() {
  return loadDemographicsCatalog().sexes.filter((s) => s.active);
}

export function listResidenceZones() {
  return loadDemographicsCatalog().residence_zones.filter((z) => z.active);
}

export function listFinancingSchemes(): FinancingScheme[] {
  return loadDemographicsCatalog().financing_schemes.filter((s) => s.active);
}

export function defaultFinancingScheme(): FinancingScheme {
  const found = listFinancingSchemes().find((s) => s.default_for_new_patient);
  if (!found) {
    throw new Error(
      "patient-demographics.v0.yaml no declara un financiamiento por defecto activo"
    );
  }
  return found;
}

export function isKnownSex(code: string): boolean {
  return listSexes().some((s) => s.code === code.trim().toUpperCase());
}

export function isKnownResidenceZone(code: string): boolean {
  return listResidenceZones().some((z) => z.code === code.trim().toUpperCase());
}

export function listUbigeoDepartments(): UbigeoDepartment[] {
  return loadUbigeoCatalog().departments;
}

export function listUbigeoProvinces(departmentCode?: string): UbigeoProvince[] {
  const provinces = loadUbigeoCatalog().provinces;
  return departmentCode
    ? provinces.filter((p) => p.department_code === departmentCode)
    : provinces;
}

export function listUbigeoDistricts(provinceCode?: string): UbigeoDistrict[] {
  const districts = loadUbigeoCatalog().districts;
  return provinceCode
    ? districts.filter((d) => d.province_code === provinceCode)
    : districts;
}

/**
 * Un UBIGEO valido es de 2, 4 o 6 digitos y su prefijo debe existir en el nivel
 * anterior. Mientras provincias y distritos no esten ingeridos, solo el nivel de
 * departamento puede comprobarse; no se acepta un codigo largo cuyo padre no
 * existe, porque eso guardaria una ubicacion que nadie puede resolver.
 */
export function isKnownUbigeo(code: string): boolean {
  const value = code.trim();
  const departments = listUbigeoDepartments();

  if (value.length === 2) {
    return departments.some((d) => d.code === value);
  }
  if (value.length === 4) {
    return listUbigeoProvinces().some((p) => p.code === value);
  }
  if (value.length === 6) {
    return listUbigeoDistricts().some((d) => d.code === value);
  }
  return false;
}

/** Nivel geografico mas fino que el catalogo puede resolver hoy. */
export function ubigeoIngestionStatus(): {
  departments: number;
  districts: number;
  provinces: number;
  resolvableLevel: "department" | "province" | "district";
} {
  const catalog = loadUbigeoCatalog();
  let resolvableLevel: "department" | "province" | "district" = "department";
  if (catalog.levels.district.status === "COMPLETE") {
    resolvableLevel = "district";
  } else if (catalog.levels.province.status === "COMPLETE") {
    resolvableLevel = "province";
  }
  return {
    departments: catalog.departments.length,
    districts: catalog.districts.length,
    provinces: catalog.provinces.length,
    resolvableLevel,
  };
}
