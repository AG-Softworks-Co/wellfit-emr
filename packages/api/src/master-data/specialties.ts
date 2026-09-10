/**
 * Catalogo de especialidades clinicas.
 *
 * Lee `config/master-data/specialties.v0.yaml`. La razon de que exista, y la
 * frontera entre especialidad, profesion, rol y UPSS, estan en la cabecera de
 * ese fichero.
 *
 * Antes esta lista era un array de TypeScript dentro de un modulo de agenda
 * (`scheduling/slot-generation.ts`). Que la terminologia viva en el codigo tiene
 * dos costes: nadie puede añadir una especialidad sin desplegar, y la lista se
 * escapa de las reglas que gobiernan al resto de catalogos —fuente, version,
 * estado de revision—. Aqui se le aplican las mismas.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { YAML } from "bun";
import { z } from "zod";

import { getProfessionalTypeById } from "./role-profile";

const nonEmpty = z.string().min(1);

const specialtySchema = z.object({
  active: z.boolean(),
  /**
   * Codigo en mayusculas, nunca numerico.
   *
   * La misma regla que en `clinical-vocabularies.v0.yaml` y por la misma razon:
   * un «01» se lee como codigo oficial de alguien. Estos no lo son.
   */
  code: z.string().regex(/^[A-Z][A-Z_]*$/, {
    message:
      "El codigo de especialidad es una palabra en mayusculas, no un numero.",
  }),
  code_status: z.enum(["PROVISIONAL_REVIEW", "CONFIRMED"]),
  description: nonEmpty.nullish(),
  display_name: nonEmpty,
  /**
   * A que profesion pertenece la especialidad.
   *
   * No es decorativo. Sin este enlace, una especialidad de psicologia y una de
   * medicina vuelven a ser indistinguibles —que es justo el defecto que se esta
   * corrigiendo— y nada impide volver a colar una profesion entera como si
   * fuera una especialidad suya.
   */
  profession: nonEmpty,
});

export const specialtiesCatalogSchema = z.object({
  country: z.literal("PE"),
  nature: z.literal("OPERATIONAL_INTERNAL_NOT_REGULATORY"),
  source: nonEmpty,
  source_retrieved_at: z.string().nullish(),
  source_version: nonEmpty,
  specialties: z.array(specialtySchema).min(1),
  supersedes: nonEmpty.nullish(),
  version: nonEmpty,
});

export type SpecialtiesCatalog = z.infer<typeof specialtiesCatalogSchema>;
export type Specialty = z.infer<typeof specialtySchema>;

const CONFIG_DIR = join(import.meta.dir, "../../../../config/master-data");

let cache: SpecialtiesCatalog | null = null;

export function parseSpecialtiesCatalog(text: string): SpecialtiesCatalog {
  const result = specialtiesCatalogSchema.safeParse(YAML.parse(text));
  if (!result.success) {
    throw new Error(
      `config/master-data/specialties.v0.yaml invalido: ${result.error.message}`
    );
  }
  const codes = new Set<string>();
  for (const entry of result.data.specialties) {
    if (codes.has(entry.code)) {
      throw new Error(`Especialidad duplicada: ${entry.code}.`);
    }
    codes.add(entry.code);
  }
  return result.data;
}

export function loadSpecialtiesCatalog(): SpecialtiesCatalog {
  if (!cache) {
    cache = parseSpecialtiesCatalog(
      readFileSync(join(CONFIG_DIR, "specialties.v0.yaml"), "utf8")
    );
  }
  return cache;
}

/** Test helper — vacia la memoria del catalogo. */
export function resetSpecialtiesCache(): void {
  cache = null;
}

/**
 * Las especialidades activas.
 *
 * Solo las activas: una especialidad retirada no se borra del fichero —hay
 * citas y parrillas escritas con ella— pero deja de ofrecerse.
 */
export function listSpecialties(): Specialty[] {
  return loadSpecialtiesCatalog().specialties.filter((entry) => entry.active);
}

/** Incluidas las inactivas: para resolver el nombre de un dato ya escrito. */
export function listAllSpecialties(): Specialty[] {
  return loadSpecialtiesCatalog().specialties;
}

export function isKnownSpecialty(code: string): boolean {
  return listSpecialties().some((entry) => entry.code === code);
}

export function specialtyNameForCode(code: string | null): string | null {
  if (!code) {
    return null;
  }
  return (
    listAllSpecialties().find((entry) => entry.code === code)?.display_name ??
    null
  );
}

export function getSpecialtyByCode(code: string): Specialty | undefined {
  return listAllSpecialties().find((entry) => entry.code === code);
}

/**
 * Las especialidades que puede ejercer una profesion.
 *
 * Es lo que impide que la pantalla ofrezca «Cardiologia» a una enfermera: no
 * por cortesia de interfaz, sino porque el enlace existe en el catalogo.
 */
export function listSpecialtiesForProfession(
  professionalTypeId: string
): Specialty[] {
  return listSpecialties().filter(
    (entry) => entry.profession === professionalTypeId
  );
}

/**
 * Errores de integridad referencial contra `professional-types.v0.yaml`.
 *
 * Una especialidad que apunta a una profesion que no existe es un catalogo
 * roto, y romperlo es facil: basta con escribir mal el `professional_type_id`.
 * La lista se comprueba en prueba, no al cargar, para que un fichero mal
 * editado falle en CI y no en la cara de quien esta agendando.
 */
export function specialtyIntegrityErrors(): string[] {
  const errors: string[] = [];
  for (const entry of listAllSpecialties()) {
    if (!getProfessionalTypeById(entry.profession)) {
      errors.push(
        `la especialidad ${entry.code} apunta a la profesion ${entry.profession}, que no existe en professional-types.v0.yaml`
      );
    }
  }
  return errors;
}
