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

import { getPeruCatalog, parsePeruCatalog } from "./peru-catalogs";

const nonEmpty = z.string().min(1);

/** Izada a modulo: crear la expresion por entrada es trabajo repetido. */
const FORBIDDEN_ADMIN_CAUSE =
  /reagend|cambio.?de.?cita|cierre.?de.?episodio|administrativ/i;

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

const ubigeoLevelSchema = z.object({
  gap: nonEmpty.nullish(),
  source: nonEmpty.nullish(),
  status: z.enum(["COMPLETE", "PENDING_INEI_INGESTION"]),
});

/** Una entrada del padron, ya resuelta a la forma que consume la aplicacion. */
export interface UbigeoDepartment {
  code: string;
  name: string;
}
export interface UbigeoProvince {
  code: string;
  department_code: string;
  name: string;
}
export interface UbigeoDistrict {
  /** Capital legal del distrito, tal como la publica el INEI. */
  capital: string | null;
  code: string;
  name: string;
  province_code: string;
}

/**
 * El YAML declara **quien manda y como se escribe**, no las filas.
 *
 * Las 2.112 entradas viven en `resources/peru/ubigeo-inei-2022.csv`, que es el
 * fichero del INEI. Tenerlas ademas aqui daria dos copias del mismo padron que
 * podrian discrepar, y la que se editara a mano ganaria sin que nadie lo note.
 */
export const ubigeoCatalogSchema = z.object({
  authority: nonEmpty,
  code_format: nonEmpty,
  country: z.literal("PE"),
  /** Nombres con tilde para pantalla. Editorial, no padron. Ver el YAML. */
  display_names: z.record(z.string().regex(/^\d{2}$/), nonEmpty).default({}),
  legal_validity_note: nonEmpty,
  levels: z.object({
    department: ubigeoLevelSchema,
    district: ubigeoLevelSchema,
    province: ubigeoLevelSchema,
  }),
  version: nonEmpty,
});

export type FinancingScheme = z.infer<typeof financingSchemeSchema>;
export type DemographicsCatalog = z.infer<typeof demographicsCatalogSchema>;
export type UbigeoCatalog = z.infer<typeof ubigeoCatalogSchema>;

const CONFIG_DIR = join(import.meta.dir, "../../../../config/master-data");
const REPO_ROOT = join(import.meta.dir, "../../../..");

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

/**
 * `true` si el codigo es un esquema de financiamiento peruano declarado.
 *
 * Sustituye al cotejo contra el catalogo EAPB de SISPRO, que exigia que la
 * aseguradora existiera en el registro colombiano. Lo que se comprueba es el
 * **esquema** —SIS, EsSalud, EPS— y no la entidad: el padron de IAFAS de
 * SUSALUD, que enumeraria a cada aseguradora, sigue sin estar disponible
 * (GAP-FIN-001).
 */
export function isKnownFinancingScheme(code: string): boolean {
  const value = code.trim().toUpperCase();
  return listFinancingSchemes().some((s) => s.code.toUpperCase() === value);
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

/**
 * El padron leido del fichero del INEI, indexado por nivel.
 *
 * Se lee una vez: son 2.112 filas que no cambian mientras el proceso vive, y
 * releerlas en cada busqueda de distrito seria pagar por un dato inmovil.
 */
let ubigeoEntriesCache: {
  departments: UbigeoDepartment[];
  districts: UbigeoDistrict[];
  provinces: UbigeoProvince[];
} | null = null;

function loadUbigeoEntries() {
  if (ubigeoEntriesCache) {
    return ubigeoEntriesCache;
  }

  const spec = getPeruCatalog("UBIGEO");
  if (!spec) {
    throw new Error("El padron UBIGEO no esta declarado en PERU_CATALOGS.");
  }
  const entries = parsePeruCatalog(
    spec,
    readFileSync(join(REPO_ROOT, spec.sourceFile), "utf8")
  );

  // El nombre con tilde solo se aplica al departamento, y solo si esta
  // declarado: es una capa de presentacion sobre el padron, nunca al reves.
  const display = loadUbigeoCatalog().display_names;

  ubigeoEntriesCache = {
    departments: entries
      .filter((entry) => entry.level === "department")
      .map((entry) => ({
        code: entry.code,
        name: display[entry.code] ?? entry.name,
      })),
    districts: entries
      .filter((entry) => entry.level === "district")
      .map((entry) => ({
        capital: entry.extra,
        code: entry.code,
        name: entry.name,
        province_code: entry.parentCode ?? entry.code.slice(0, 4),
      })),
    provinces: entries
      .filter((entry) => entry.level === "province")
      .map((entry) => ({
        code: entry.code,
        department_code: entry.parentCode ?? entry.code.slice(0, 2),
        name: entry.name,
      })),
  };
  return ubigeoEntriesCache;
}

export function listUbigeoDepartments(): UbigeoDepartment[] {
  return loadUbigeoEntries().departments;
}

export function listUbigeoProvinces(departmentCode?: string): UbigeoProvince[] {
  const provinces = loadUbigeoEntries().provinces;
  return departmentCode
    ? provinces.filter((p) => p.department_code === departmentCode)
    : provinces;
}

export function listUbigeoDistricts(provinceCode?: string): UbigeoDistrict[] {
  const districts = loadUbigeoEntries().districts;
  return provinceCode
    ? districts.filter((d) => d.province_code === provinceCode)
    : districts;
}

/**
 * Un UBIGEO valido es de 2, 4 o 6 digitos y existe en su nivel.
 *
 * Con el padron del INEI ingerido, los tres niveles se comprueban de verdad: un
 * codigo largo cuyo padre no existe guardaria una ubicacion que nadie puede
 * resolver.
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
  const entries = loadUbigeoEntries();
  let resolvableLevel: "department" | "province" | "district" = "department";
  if (catalog.levels.district.status === "COMPLETE") {
    resolvableLevel = "district";
  } else if (catalog.levels.province.status === "COMPLETE") {
    resolvableLevel = "province";
  }
  return {
    departments: entries.departments.length,
    districts: entries.districts.length,
    provinces: entries.provinces.length,
    resolvableLevel,
  };
}

export const professionalRegistrySchema = z.object({
  active: z.boolean(),
  code: nonEmpty,
  display_name: nonEmpty,
  notes: nonEmpty.nullish(),
  number_label: nonEmpty,
  profession: nonEmpty,
  provenance: nonEmpty,
  short_name: nonEmpty,
  verification: z.enum(["NOT_AUTOMATED", "AUTOMATED"]),
});

export const professionalRegistriesCatalogSchema = z.object({
  country: z.literal("PE"),
  legal_validity_note: nonEmpty,
  registries: z
    .array(professionalRegistrySchema)
    .min(1)
    .superRefine((entries, ctx) => {
      const seen = new Set<string>();
      for (const [index, entry] of entries.entries()) {
        if (seen.has(entry.code)) {
          ctx.addIssue({
            code: "custom",
            message: `Codigo de colegio duplicado '${entry.code}'`,
            path: [index, "code"],
          });
        }
        seen.add(entry.code);
      }
    }),
  version: nonEmpty,
});

export type ProfessionalRegistry = z.infer<typeof professionalRegistrySchema>;
export type ProfessionalRegistriesCatalog = z.infer<
  typeof professionalRegistriesCatalogSchema
>;

let registriesCache: ProfessionalRegistriesCatalog | null = null;

export function parseProfessionalRegistriesCatalog(
  text: string
): ProfessionalRegistriesCatalog {
  const result = professionalRegistriesCatalogSchema.safeParse(
    YAML.parse(text)
  );
  if (!result.success) {
    throw new Error(
      `Catalogo de colegios profesionales invalido: ${z.prettifyError(result.error)}`
    );
  }
  return result.data;
}

export function loadProfessionalRegistriesCatalog(): ProfessionalRegistriesCatalog {
  if (registriesCache) {
    return registriesCache;
  }
  registriesCache = parseProfessionalRegistriesCatalog(
    readFileSync(join(CONFIG_DIR, "professional-registries.v0.yaml"), "utf8")
  );
  return registriesCache;
}

export function resetProfessionalRegistriesCache(): void {
  registriesCache = null;
}

export function listProfessionalRegistries(): ProfessionalRegistry[] {
  return loadProfessionalRegistriesCatalog().registries.filter((r) => r.active);
}

export function isKnownProfessionalRegistry(code: string): boolean {
  // `RETHUS_LEGACY` marca colegiaturas migradas del registro colombiano: no es
  // un colegio peruano, pero tampoco puede rechazarse o se perderia el dato de
  // un profesional cargado antes de la canonizacion.
  const value = code.trim();
  return (
    value === "RETHUS_LEGACY" ||
    listProfessionalRegistries().some((r) => r.code === value)
  );
}

export interface UbigeoSearchResult {
  code: string;
  level: "department" | "province" | "district";
  name: string;
  /** Ruta legible: «Lima / Lima / Miraflores». */
  path: string;
}

/**
 * Busca ubicaciones en el nivel mas fino ingerido.
 *
 * Devuelve distritos si el padron esta cargado, provincias si solo llegan hasta
 * ahi, y departamentos mientras no haya nada mas. La UI no tiene que cambiar
 * cuando entre GAP-GEO-001: la lista se profundiza sola.
 */
export function searchUbigeo(query: string, limit = 20): UbigeoSearchResult[] {
  const needle = query.trim().toLowerCase();
  const departments = listUbigeoDepartments();
  const departmentName = new Map(departments.map((d) => [d.code, d.name]));
  const provinces = listUbigeoProvinces();
  const provinceName = new Map(provinces.map((p) => [p.code, p.name]));
  const districts = listUbigeoDistricts();

  let pool: UbigeoSearchResult[];
  if (districts.length > 0) {
    pool = districts.map((district) => {
      const province = provinceName.get(district.province_code) ?? "";
      const department = departmentName.get(district.code.slice(0, 2)) ?? "";
      return {
        code: district.code,
        level: "district" as const,
        name: district.name,
        path: [department, province, district.name].filter(Boolean).join(" / "),
      };
    });
  } else if (provinces.length > 0) {
    pool = provinces.map((province) => ({
      code: province.code,
      level: "province" as const,
      name: province.name,
      path: [departmentName.get(province.department_code), province.name]
        .filter(Boolean)
        .join(" / "),
    }));
  } else {
    pool = departments.map((department) => ({
      code: department.code,
      level: "department" as const,
      name: department.name,
      path: department.name,
    }));
  }

  const matches = needle
    ? pool.filter(
        (entry) =>
          entry.path.toLowerCase().includes(needle) ||
          entry.code.startsWith(needle)
      )
    : pool;

  return matches.sort((a, b) => a.path.localeCompare(b.path)).slice(0, limit);
}

export function getUbigeoLabel(code: string): string | undefined {
  return searchUbigeo(code, 1).find((entry) => entry.code === code)?.path;
}

export const returnReasonSchema = z.object({
  active: z.boolean(),
  code: nonEmpty,
  default_destination: z.enum(["restock", "destroy"]),
  description: nonEmpty,
  display_name: nonEmpty,
  requires_note: z.boolean(),
  wasteful: z.boolean(),
});

export const returnReasonsCatalogSchema = z.object({
  country: z.literal("PE"),
  /** Declara en el dato que no hay causal administrativa (R—03). */
  policy: z.literal("NO_ADMINISTRATIVE_CAUSE"),
  reasons: z
    .array(returnReasonSchema)
    .min(1)
    .superRefine((reasons, ctx) => {
      // La regla vive aquí, no solo en el comentario del YAML: si alguien
      // añade «reagendamiento» o «cambio de cita», el catálogo no carga.
      for (const [index, reason] of reasons.entries()) {
        if (
          FORBIDDEN_ADMIN_CAUSE.test(reason.code) ||
          FORBIDDEN_ADMIN_CAUSE.test(reason.display_name)
        ) {
          ctx.addIssue({
            code: "custom",
            message: `Causal administrativa prohibida por R—03: '${reason.code}'`,
            path: [index, "code"],
          });
        }
      }
    }),
  rule_ref: nonEmpty,
  version: nonEmpty,
});

export type ReturnReasonEntry = z.infer<typeof returnReasonSchema>;
export type ReturnReasonsCatalog = z.infer<typeof returnReasonsCatalogSchema>;

let returnReasonsCache: ReturnReasonsCatalog | null = null;

export function parseReturnReasonsCatalog(text: string): ReturnReasonsCatalog {
  const result = returnReasonsCatalogSchema.safeParse(YAML.parse(text));
  if (!result.success) {
    throw new Error(
      `Catalogo de motivos de devolucion invalido: ${z.prettifyError(result.error)}`
    );
  }
  return result.data;
}

export function loadReturnReasonsCatalog(): ReturnReasonsCatalog {
  if (returnReasonsCache) {
    return returnReasonsCache;
  }
  returnReasonsCache = parseReturnReasonsCatalog(
    readFileSync(join(CONFIG_DIR, "medication-return-reasons.v0.yaml"), "utf8")
  );
  return returnReasonsCache;
}

export function resetReturnReasonsCache(): void {
  returnReasonsCache = null;
}

export function listReturnReasons(): ReturnReasonEntry[] {
  return loadReturnReasonsCatalog().reasons.filter((reason) => reason.active);
}

export const dischargeDestinationSchema = z.object({
  active: z.boolean(),
  code: nonEmpty,
  code_status: nonEmpty,
  default_for_ambulatory: z.boolean(),
  description: nonEmpty,
  display_name: nonEmpty,
  is_death: z.boolean(),
  official_code: nonEmpty.nullish(),
  requires_note: z.boolean(),
  requires_referral: z.boolean(),
});

export const dischargeDestinationsCatalogSchema = z.object({
  country: z.literal("PE"),
  destinations: z
    .array(dischargeDestinationSchema)
    .min(1)
    .superRefine((items, ctx) => {
      const defaults = items.filter((item) => item.default_for_ambulatory);
      if (defaults.length !== 1) {
        ctx.addIssue({
          code: "custom",
          message: `Debe haber exactamente un default_for_ambulatory; hay ${defaults.length}`,
          path: [],
        });
      }
    }),
  legal_validity_note: nonEmpty,
  version: nonEmpty,
});

export type DischargeDestinationEntry = z.infer<
  typeof dischargeDestinationSchema
>;

let dischargeCache: z.infer<typeof dischargeDestinationsCatalogSchema> | null =
  null;

export function parseDischargeDestinationsCatalog(text: string) {
  const result = dischargeDestinationsCatalogSchema.safeParse(YAML.parse(text));
  if (!result.success) {
    throw new Error(
      `Catalogo de destinos de egreso invalido: ${z.prettifyError(result.error)}`
    );
  }
  return result.data;
}

export function resetDischargeDestinationsCache(): void {
  dischargeCache = null;
}

export function listDischargeDestinations(): DischargeDestinationEntry[] {
  dischargeCache ??= parseDischargeDestinationsCatalog(
    readFileSync(join(CONFIG_DIR, "discharge-destinations.v0.yaml"), "utf8")
  );
  return dischargeCache.destinations.filter((item) => item.active);
}
