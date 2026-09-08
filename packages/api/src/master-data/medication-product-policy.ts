/**
 * Política de identificación del producto dispensado (v0) — Perú.
 * SSOT YAML: `config/master-data/medication-product-policy.v0.yaml`
 *
 * Atiende C-1 (la escalera OFF/SOFT/HARD) y C-2 (el histórico se declara
 * desconocido, no se retro-adivina).
 *
 * El YAML es entrada externa leída de disco, así que se valida con Zod en el
 * borde y los tipos se derivan del esquema — mismo contrato que
 * `./document-types` y `./facilities`. Un fichero malformado revienta al
 * cargar, en vez de dejar la política a medias sin que nadie lo note.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { YAML } from "bun";
import { z } from "zod";

const nonEmpty = z.string().min(1);

/**
 * Los tres estados de la exigencia.
 *
 * - `OFF`: no se pide el código y no se registra su ausencia.
 * - `SOFT`: se pide, se acepta vacío, y el hueco queda registrado.
 * - `HARD`: se pide, y despachar sin él exige un motivo tipificado.
 *
 * **Ninguno impide despachar.** `HARD` no es un muro: es una pregunta que hay
 * que contestar. Una regla de datos que detiene a farmacia repetiría en el
 * sistema nuevo el pecado del que se está sustituyendo.
 */
export const SISMED_MODES = ["OFF", "SOFT", "HARD"] as const;
export type SismedMode = (typeof SISMED_MODES)[number];

export const dataOriginSchema = z.object({
  /** `false` para lo que solo existe como estado heredado o aún no cargado. */
  accepts_new: z.boolean(),
  code: nonEmpty,
  description: nonEmpty,
  display_name: nonEmpty,
  /** `true` solo si viene de un padrón oficial y por tanto es reportable. */
  is_official: z.boolean(),
});

export const missingCodeReasonSchema = z.object({
  code: nonEmpty,
  description: nonEmpty,
  display_name: nonEmpty,
});

export const medicationProductPolicySchema = z.object({
  country: z.literal("PE"),
  data_origins: z.array(dataOriginSchema).min(1),
  missing_code_reasons: z.array(missingCodeReasonSchema).min(1),
  /**
   * Se exige junto al modo: un modo sin motivo escrito es un modo que nadie
   * sabe si sigue vigente ni qué haría falta para moverlo.
   */
  mode_rationale: nonEmpty,
  rule_ref: nonEmpty,
  sismed_validation_mode: z.enum(SISMED_MODES),
  version: nonEmpty,
});

export type MedicationProductPolicy = z.infer<
  typeof medicationProductPolicySchema
>;
export type DataOrigin = z.infer<typeof dataOriginSchema>;
export type MissingCodeReason = z.infer<typeof missingCodeReasonSchema>;

/** El origen de todo lo dispensado antes de que existiera este concepto. */
export const ORIGIN_UNKNOWN = "NO_IDENTIFICADO";

function loadPolicy(): MedicationProductPolicy {
  const path = join(
    import.meta.dir,
    "../../../../config/master-data/medication-product-policy.v0.yaml"
  );
  const parsed = medicationProductPolicySchema.parse(
    YAML.parse(readFileSync(path, "utf8"))
  );

  const codes = parsed.data_origins.map((origin) => origin.code);
  if (new Set(codes).size !== codes.length) {
    throw new Error(
      "medication-product-policy: hay orígenes de dato duplicados."
    );
  }

  /*
    Sin el origen desconocido no se puede migrar el historico, y sin poder
    migrarlo la columna nace mintiendo: diria «capturado a mano» de
    dispensaciones que nadie capturo.
  */
  if (!codes.includes(ORIGIN_UNKNOWN)) {
    throw new Error(
      `medication-product-policy: falta el origen ${ORIGIN_UNKNOWN}, que es el del histórico.`
    );
  }

  return parsed;
}

const POLICY = loadPolicy();

export function medicationProductPolicy(): MedicationProductPolicy {
  return POLICY;
}

export function sismedMode(): SismedMode {
  return POLICY.sismed_validation_mode;
}

export function dataOrigins(): DataOrigin[] {
  return POLICY.data_origins;
}

export function isDataOrigin(code: string): boolean {
  return POLICY.data_origins.some((origin) => origin.code === code);
}

/** Los que farmacia puede elegir hoy al registrar una dispensación nueva. */
export function selectableDataOrigins(): DataOrigin[] {
  return POLICY.data_origins.filter((origin) => origin.accepts_new);
}

export function isMissingCodeReason(code: string): boolean {
  return POLICY.missing_code_reasons.some((reason) => reason.code === code);
}

export function missingCodeReasons(): MissingCodeReason[] {
  return POLICY.missing_code_reasons;
}
