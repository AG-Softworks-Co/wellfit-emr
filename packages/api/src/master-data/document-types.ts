/**
 * Catalogo canonico de tipos de documento de identidad (v0) — Peru.
 * SSOT YAML: `config/master-data/document-types.v0.yaml`
 *
 * Atiende PER-ID-001 (MUST): identificar por tipo y numero de documento segun
 * identificaciones estandar de salud, sin fusion silenciosa de identidades.
 *
 * El YAML es entrada externa leida de disco, asi que se valida con Zod en el
 * borde y los tipos se derivan del esquema — mismo contrato que
 * `@ibt-his-platform/env`, `./facilities` y `./role-profile`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { YAML } from "bun";
import { z } from "zod";

const nonEmpty = z.string().min(1);

/** Izada a modulo: crear la expresion por llamada es trabajo repetido. */
const DIGITS_ONLY = /^\d+$/;

export const documentTypeSchema = z.object({
  active: z.boolean(),
  aliases: z.array(nonEmpty).default([]),
  applies_to: z.array(z.enum(["patient", "practitioner"])).min(1),
  code: nonEmpty,
  /** Estado del binding al codigo maestro de MINSA; nunca se inventa. */
  code_status: nonEmpty,
  default_for_new_patient: z.boolean(),
  display_name: nonEmpty,
  issuer: nonEmpty.nullish(),
  length_max: z.number().int().positive().nullish(),
  length_min: z.number().int().positive().nullish(),
  minsa_code: nonEmpty.nullish(),
  nationality_scope: z.enum(["national", "foreign", "any"]),
  notes: nonEmpty.nullish(),
  numeric_only: z.boolean(),
  provenance: nonEmpty,
  short_name: nonEmpty,
});

export const documentTypesCatalogSchema = z.object({
  country: z.literal("PE"),
  document_types: z
    .array(documentTypeSchema)
    .min(1, "El catalogo no declara tipos de documento")
    .superRefine((types, ctx) => {
      const seen = new Set<string>();
      for (const [index, type] of types.entries()) {
        if (seen.has(type.code)) {
          ctx.addIssue({
            code: "custom",
            message: `Codigo duplicado '${type.code}'`,
            path: [index, "code"],
          });
        }
        seen.add(type.code);
      }

      const defaults = types.filter((t) => t.default_for_new_patient);
      if (defaults.length !== 1) {
        ctx.addIssue({
          code: "custom",
          message: `Debe haber exactamente un default_for_new_patient; hay ${defaults.length}`,
          path: [],
        });
      }

      for (const [index, type] of types.entries()) {
        if (
          type.length_min != null &&
          type.length_max != null &&
          type.length_min > type.length_max
        ) {
          ctx.addIssue({
            code: "custom",
            message: `length_min mayor que length_max en '${type.code}'`,
            path: [index, "length_min"],
          });
        }
      }
    }),
  legal_validity_note: nonEmpty,
  requirement_ref: nonEmpty,
  version: nonEmpty,
});

export type CanonicalDocumentType = z.infer<typeof documentTypeSchema>;
export type DocumentTypesCatalog = z.infer<typeof documentTypesCatalogSchema>;

const CATALOG_PATH = join(
  import.meta.dir,
  "../../../../config/master-data/document-types.v0.yaml"
);

let cached: DocumentTypesCatalog | null = null;

/** Parseo y validacion puros, separados del IO para poder probarlos. */
export function parseDocumentTypesCatalog(text: string): DocumentTypesCatalog {
  const result = documentTypesCatalogSchema.safeParse(YAML.parse(text));
  if (!result.success) {
    throw new Error(
      `Catalogo de tipos de documento invalido: ${z.prettifyError(result.error)}`
    );
  }
  return result.data;
}

export function loadDocumentTypesCatalog(): DocumentTypesCatalog {
  if (cached) {
    return cached;
  }
  cached = parseDocumentTypesCatalog(readFileSync(CATALOG_PATH, "utf8"));
  return cached;
}

/** Helper de test — limpia el catalogo memoizado. */
export function resetDocumentTypesCatalogCache(): void {
  cached = null;
}

export function listDocumentTypes(): CanonicalDocumentType[] {
  return loadDocumentTypesCatalog().document_types.filter((t) => t.active);
}

export function listDocumentTypesFor(
  subject: "patient" | "practitioner"
): CanonicalDocumentType[] {
  return listDocumentTypes().filter((t) => t.applies_to.includes(subject));
}

export function getDocumentType(
  code: string
): CanonicalDocumentType | undefined {
  return loadDocumentTypesCatalog().document_types.find(
    (t) => t.code === code.trim().toUpperCase()
  );
}

export function isKnownDocumentType(code: string): boolean {
  return getDocumentType(code) !== undefined;
}

/** Tipo por defecto al registrar un paciente nuevo. */
export function defaultPatientDocumentType(): CanonicalDocumentType {
  const found = listDocumentTypes().find((t) => t.default_for_new_patient);
  if (!found) {
    throw new Error(
      "document-types.v0.yaml no declara un default_for_new_patient activo"
    );
  }
  return found;
}

export interface DocumentNumberIssue {
  code: string;
  message: string;
}

/**
 * Valida el numero contra las reglas declaradas del tipo.
 *
 * Solo comprueba lo que el catalogo afirma: si `length_min`/`length_max` o
 * `numeric_only` no estan fijados, no se inventa una regla. Un DNI mal formado
 * se rechaza; un pasaporte extranjero no se rechaza por formato porque su
 * formato depende del pais emisor.
 */
export function validateDocumentNumber(
  typeCode: string,
  documentNumber: string
): DocumentNumberIssue | null {
  const type = getDocumentType(typeCode);
  if (!type) {
    return {
      code: "UNKNOWN_DOCUMENT_TYPE",
      message: `Tipo de documento no reconocido: ${typeCode}.`,
    };
  }

  const value = documentNumber.trim();

  if (type.code === "SIN_DOCUMENTO") {
    return value.length > 0
      ? {
          code: "NUMBER_NOT_ALLOWED",
          message:
            "«Sin documento de identidad» no admite número. Regularice la identidad para registrar uno.",
        }
      : null;
  }

  if (value.length === 0) {
    return {
      code: "NUMBER_REQUIRED",
      message: `Indique el número de ${type.short_name}.`,
    };
  }

  if (type.numeric_only && !DIGITS_ONLY.test(value)) {
    return {
      code: "NUMBER_NOT_NUMERIC",
      message: `El ${type.short_name} solo admite dígitos.`,
    };
  }

  if (type.length_min != null && value.length < type.length_min) {
    return {
      code: "NUMBER_TOO_SHORT",
      message: `El ${type.short_name} tiene ${type.length_min} caracteres.`,
    };
  }

  if (type.length_max != null && value.length > type.length_max) {
    return {
      code: "NUMBER_TOO_LONG",
      message: `El ${type.short_name} tiene como máximo ${type.length_max} caracteres.`,
    };
  }

  return null;
}
