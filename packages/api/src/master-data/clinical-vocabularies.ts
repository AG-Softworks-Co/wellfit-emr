/**
 * Vocabularios clinicos cerrados y propios.
 *
 * Lee `config/master-data/clinical-vocabularies.v0.yaml`. La razon de que
 * existan y la regla que los gobierna estan en la cabecera de ese fichero; en
 * corto: sustituyen tablas RIPS colombianas, **no** son codigos regulatorios y
 * lo dicen.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { YAML } from "bun";
import { z } from "zod";

const nonEmpty = z.string().min(1);

const vocabularyEntrySchema = z.object({
  active: z.boolean(),
  /**
   * Una palabra en mayusculas que puede llevar digitos, pero nunca empezar por
   * uno.
   *
   * La regla era `^[A-Z][A-Z_]*$` —sin digitos en absoluto— y hay que decir por
   * que se afloja, porque aflojar una regla de terminologia en este proyecto
   * necesita justificarse.
   *
   * Lo que la regla existe para impedir es que un codigo INTERNO se lea como
   * codigo de una autoridad: un `01` parece de un padron y no lo es. Ese peligro
   * esta en el codigo NUMERICO, no en el digito.
   *
   * `HBA1C`, `PUNTAJE_PHQ9` y `PUNTAJE_GAD7` llevan digito porque el digito es
   * parte del nombre del instrumento —la hemoglobina glicosilada es A1c, el
   * cuestionario es el PHQ-9—. Escribirlos `HBAUNOC` o `PUNTAJE_PHQNUEVE` no
   * los haria mas seguros: los haria irreconocibles, que es peor.
   *
   * Exigir la primera letra conserva intacto lo que importaba: `01` sigue
   * fallando, y cualquier cosa que empiece por numero tambien.
   */
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/, {
    message:
      "El codigo es una palabra en mayusculas y no puede empezar por un numero: un «01» se lee como codigo oficial.",
  }),
  code_status: z.enum(["PROVISIONAL_REVIEW", "CONFIRMED"]),
  description: nonEmpty.nullish(),
  display_name: nonEmpty,
  provenance: nonEmpty,
});

const diagnosisCertaintySchema = vocabularyEntrySchema.extend({
  default_for_new_diagnosis: z.boolean(),
});

/**
 * Tipo de observacion, con su unidad esperada.
 *
 * El enlace tipo -> unidad es el motivo de que este vocabulario exista. Validar
 * el tipo por un lado y la unidad por otro deja pasar el error que de verdad
 * ocurre: una temperatura registrada en kilos. Las dos listas por separado
 * dirian que ambos valores son validos, porque lo son — cada uno en su sitio.
 *
 * `measurement` lleva unidad y no lleva `scale_max`; `scale` al reves. Una
 * escala no tiene unidad: un PHQ-9 no se mide en «puntos» como un peso se mide
 * en kilos, se puntua sobre un maximo. El `superRefine` lo exige en vez de
 * confiar en que quien edite el YAML lo recuerde.
 */
const observationTypeSchema = vocabularyEntrySchema
  .extend({
    kind: z.enum(["measurement", "scale"]),
    /**
     * Pista de mapeo a LOINC. INFORMATIVA: no se valida, no se expone como
     * `code_system` y no acredita conformidad con LOINC (GAP-OBS-001).
     */
    loinc_hint: z.string().nullish(),
    scale_max: z.number().positive().nullish(),
    unit: z.string().nullish(),
  })
  .superRefine((entry, ctx) => {
    if (entry.kind === "measurement" && !entry.unit) {
      ctx.addIssue({
        code: "custom",
        message: `«${entry.code}» es una medida y no declara unidad. Sin unidad no se puede comprobar que el valor este en la magnitud correcta.`,
        path: ["unit"],
      });
    }
    if (entry.kind === "scale" && entry.unit) {
      ctx.addIssue({
        code: "custom",
        message: `«${entry.code}» es una escala y declara unidad «${entry.unit}». Una escala se puntua sobre un maximo, no se mide en unidades.`,
        path: ["unit"],
      });
    }
  });

export const clinicalVocabulariesSchema = z.object({
  admission_origins: z.array(vocabularyEntrySchema).min(1),
  country: z.literal("PE"),
  dose_units: z.array(vocabularyEntrySchema).min(1),
  observation_types: z.array(observationTypeSchema).min(1),
  observation_units: z.array(vocabularyEntrySchema).min(1),
  pharmaceutical_forms: z.array(vocabularyEntrySchema).min(1),
  routes_of_administration: z.array(vocabularyEntrySchema).min(1),
  service_units: z.array(vocabularyEntrySchema).min(1),
  /**
   * Exactamente una certeza por defecto. Con ninguna, la pantalla abriria el
   * formulario sin nada elegido y el medico marcaria la primera; con dos, cual
   * gana dependeria del orden del fichero.
   */
  diagnosis_certainties: z
    .array(diagnosisCertaintySchema)
    .min(1)
    .superRefine((entries, ctx) => {
      const defaults = entries.filter(
        (entry) => entry.default_for_new_diagnosis
      );
      if (defaults.length !== 1) {
        ctx.addIssue({
          code: "custom",
          message: `Debe haber exactamente una certeza por defecto; hay ${defaults.length}.`,
          path: [],
        });
      }
    }),
  nature: z.literal("OPERATIONAL_INTERNAL_NOT_REGULATORY"),
  version: nonEmpty,
});

export type ClinicalVocabularies = z.infer<typeof clinicalVocabulariesSchema>;
export type DiagnosisCertainty =
  ClinicalVocabularies["diagnosis_certainties"][number];
export type AdmissionOrigin = ClinicalVocabularies["admission_origins"][number];
export type VocabularyEntry = z.infer<typeof vocabularyEntrySchema>;
export type ObservationType = z.infer<typeof observationTypeSchema>;

const CONFIG_DIR = join(import.meta.dir, "../../../../config/master-data");

let cache: ClinicalVocabularies | null = null;

export function parseClinicalVocabularies(text: string): ClinicalVocabularies {
  const result = clinicalVocabulariesSchema.safeParse(YAML.parse(text));
  if (!result.success) {
    throw new Error(
      `Vocabularios clinicos invalidos: ${result.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}`
    );
  }
  return result.data;
}

export function loadClinicalVocabularies(): ClinicalVocabularies {
  if (!cache) {
    cache = parseClinicalVocabularies(
      readFileSync(join(CONFIG_DIR, "clinical-vocabularies.v0.yaml"), "utf8")
    );
  }
  return cache;
}

export function listDiagnosisCertainties(): DiagnosisCertainty[] {
  return loadClinicalVocabularies().diagnosis_certainties.filter(
    (entry) => entry.active
  );
}

export function defaultDiagnosisCertainty(): DiagnosisCertainty {
  const found = listDiagnosisCertainties().find(
    (entry) => entry.default_for_new_diagnosis
  );
  if (!found) {
    throw new Error("No hay certeza diagnostica por defecto declarada.");
  }
  return found;
}

export function isKnownDiagnosisCertainty(code: string): boolean {
  return listDiagnosisCertainties().some(
    (entry) => entry.code === code.trim().toUpperCase()
  );
}

function activeEntries(
  key:
    | "dose_units"
    | "observation_units"
    | "pharmaceutical_forms"
    | "routes_of_administration"
    | "service_units"
): VocabularyEntry[] {
  return loadClinicalVocabularies()[key].filter((entry) => entry.active);
}

export function listPharmaceuticalForms(): VocabularyEntry[] {
  return activeEntries("pharmaceutical_forms");
}

export function listDoseUnits(): VocabularyEntry[] {
  return activeEntries("dose_units");
}

export function listServiceUnitKinds(): VocabularyEntry[] {
  return activeEntries("service_units");
}

/**
 * Vias de administracion (`ORAL`, `INTRAVENOSA`, `INHALATORIA`...).
 *
 * `medication_order.route_code` era `z.string()` libre hasta hoy. La via decide
 * si «5 mL» se beben o se inyectan, asi que no es un campo descriptivo.
 */
export function listRoutesOfAdministration(): VocabularyEntry[] {
  return activeEntries("routes_of_administration");
}

/**
 * Los tres `isKnown*` que faltaban.
 *
 * Los vocabularios estaban declarados y solo tenian `list*()`: se publicaban a
 * la pantalla y **nadie los hacia cumplir**. Un desplegable correcto no es una
 * barrera —quien llama a la API no pasa por el desplegable—, asi que
 * `service_code`, `dosage_form` y `dose_unit` aceptaban cualquier cadena.
 *
 * Se normaliza a mayusculas antes de comparar, como en `isKnownAdmissionOrigin`:
 * el vocabulario es de codigos, y `tableta` y `TABLETA` son el mismo codigo
 * escrito por dos manos distintas. Lo que no se hace es adivinar mas alla de
 * eso: `CON-EXT` no se parece a `CONSULTA_EXTERNA` y debe fallar.
 */
/**
 * Mayusculas y sin tildes, que es como estan escritos los codigos.
 *
 * Quitar la tilde NO es adivinar. «capsula» y «cápsula» son la misma palabra
 * escrita por dos manos, y el codigo es ASCII por regla del propio vocabulario;
 * sin este paso, la siembra escribia «cápsula» y el catalogo la rechazaba por
 * un acento. Lo que sigue sin pasar es lo que de verdad es otra cosa: `CON-EXT`
 * no se parece a `CONSULTA_EXTERNA` y tiene que fallar.
 */
function normalizeCode(code: string): string {
  return code
    .trim()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase();
}

function isKnownIn(
  entries: VocabularyEntry[],
  code: string | null | undefined
): boolean {
  if (!code) {
    return false;
  }
  const normalized = normalizeCode(code);
  return entries.some((entry) => entry.code === normalized);
}

/** Forma farmaceutica (`TABLETA`, `JARABE`...). */
export function isKnownPharmaceuticalForm(code: string): boolean {
  return isKnownIn(listPharmaceuticalForms(), code);
}

/** Unidad de dosis (`MG`, `ML`, `TABLETA`...). */
export function isKnownDoseUnit(code: string): boolean {
  return isKnownIn(listDoseUnits(), code);
}

/** Via de administracion (`ORAL`, `INTRAMUSCULAR`...). */
export function isKnownRouteOfAdministration(code: string): boolean {
  return isKnownIn(listRoutesOfAdministration(), code);
}

/** Tipos de observacion activos, medidas y escalas. */
export function listObservationTypes(): ObservationType[] {
  return loadClinicalVocabularies().observation_types.filter(
    (entry) => entry.active
  );
}

/** Unidades de observacion activas (`MM_HG`, `KG`, `POR_MINUTO`...). */
export function listObservationUnits(): VocabularyEntry[] {
  return activeEntries("observation_units");
}

/** El tipo de observacion, o `null` si no esta en el vocabulario. */
export function findObservationType(code: string): ObservationType | null {
  const normalized = normalizeCode(code);
  return (
    listObservationTypes().find((entry) => entry.code === normalized) ?? null
  );
}

/** Tipo de observacion (`TEMPERATURA`, `PESO`, `PUNTAJE_PHQ9`...). */
export function isKnownObservationType(code: string): boolean {
  return findObservationType(code) !== null;
}

/** Unidad de observacion (`MM_HG`, `KG`...). */
export function isKnownObservationUnit(code: string): boolean {
  return isKnownIn(listObservationUnits(), code);
}

export interface ObservationUnitProblem {
  message: string;
}

/**
 * Comprueba que la unidad corresponde al tipo, que es lo unico que atrapa el
 * error real.
 *
 * Los dos vocabularios por separado no sirven de nada aqui: `TEMPERATURA` es un
 * tipo valido y `KG` es una unidad valida, asi que validarlos uno a uno deja
 * pasar «temperatura: 37.8 kg» con las dos comprobaciones en verde. Lo que no
 * puede pasar es la COMBINACION.
 *
 * Devuelve el problema en vez de lanzarlo: quien llama decide si es un
 * `BAD_REQUEST` de API o un aviso de importacion, y este modulo no conoce oRPC.
 */
export function checkObservationUnit(
  typeCode: string,
  unitCode: string | null | undefined
): ObservationUnitProblem | null {
  const type = findObservationType(typeCode);
  if (!type) {
    return {
      message: `Tipo de observacion no reconocido: «${typeCode}». Los declarados en clinical-vocabularies.v0.yaml son ${listObservationTypes()
        .map((entry) => entry.code)
        .join(", ")}.`,
    };
  }

  if (type.kind === "scale") {
    /*
      Una escala no lleva unidad. Antes se guardaban `EVA` y `pts`, que no son
      unidades de nada: una es el nombre de la escala y la otra la abreviatura
      de «puntos». Se rechaza cualquier unidad, no solo esas dos.
    */
    if (unitCode) {
      return {
        message: `«${type.code}» es una escala y no lleva unidad: se puntua de 0 a ${type.scale_max}. Se recibio «${unitCode}».`,
      };
    }
    return null;
  }

  /*
    Sin unidad NO es un error: es una omision sin ambiguedad.

    El tipo declara exactamente una unidad, asi que una presion sistolica sin
    unidad no es un numero sin magnitud — es un numero cuya magnitud ya dice el
    tipo. Rechazarla obligaria a repetir «MM_HG» en cada llamada para no aportar
    nada, y la friccion sin ganancia de seguridad acaba en que alguien rellena
    el campo con lo primero que pasa la validacion.

    Lo que si se rechaza es la unidad EQUIVOCADA, que es el error que de verdad
    ocurre. `resolveObservationUnit` devuelve la unidad que hay que escribir.
  */
  if (!unitCode) {
    return null;
  }

  const normalized = normalizeCode(unitCode);
  if (normalized !== type.unit) {
    return {
      message: `«${type.code}» se mide en ${type.unit}, no en «${unitCode}».`,
    };
  }

  return null;
}

/**
 * La unidad que hay que ESCRIBIR para un tipo dado.
 *
 * Una medida se guarda siempre con su unidad, la haya mandado el llamante o no:
 * el tipo la determina y dejar la columna nula obligaria a cada lector a
 * volver al vocabulario para saber si «120» son mmHg o kilopascales. Una escala
 * se guarda siempre sin unidad, porque no tiene.
 *
 * Se llama DESPUES de `checkObservationUnit`, que es quien rechaza la
 * combinacion imposible. Aqui ya no hay nada que decidir, solo que normalizar.
 */
export function resolveObservationUnit(
  typeCode: string,
  unitCode: string | null | undefined
): string | null {
  const type = findObservationType(typeCode);
  if (!type) {
    return unitCode ?? null;
  }
  if (type.kind === "scale") {
    return null;
  }
  return type.unit ?? (unitCode ? normalizeCode(unitCode) : null);
}

/**
 * Comprueba que el puntaje cabe en la escala.
 *
 * El maximo es definicional del instrumento, no un umbral clinico: un PHQ-9 son
 * nueve items de 0 a 3 y no puede dar 30. Por eso se puede comprobar sin que
 * nadie firme un criterio — no se esta juzgando si el valor es preocupante,
 * solo si existe.
 */
export function checkObservationScaleValue(
  typeCode: string,
  value: number | null | undefined
): ObservationUnitProblem | null {
  const type = findObservationType(typeCode);
  if (!type || type.kind !== "scale" || value === null || value === undefined) {
    return null;
  }
  if (value < 0 || (type.scale_max != null && value > type.scale_max)) {
    return {
      message: `«${type.code}» se puntua de 0 a ${type.scale_max}; se recibio ${value}.`,
    };
  }
  return null;
}

/**
 * UPSS: Unidad Productora de Servicios de Salud (NTS 021-MINSA).
 *
 * Es el eje «donde se presta», y no debe confundirse con la especialidad del
 * profesional ni con su profesion ni con su rol. `EMERGENCIA` es una UPSS;
 * «Medicina de Emergencias» es una especialidad, y vive en
 * `specialties.v0.yaml`.
 */
export function isKnownUpss(code: string): boolean {
  return isKnownIn(listServiceUnitKinds(), code);
}

/** El codigo canonico de un valor, o `null` si no esta en el vocabulario. */
export function canonicalVocabularyCode(code: string): string {
  return normalizeCode(code);
}

/** El codigo canonico de una UPSS, o `null` si no lo es. */
export function canonicalUpssCode(code: string): string | null {
  const normalized = normalizeCode(code);
  return listServiceUnitKinds().some((entry) => entry.code === normalized)
    ? normalized
    : null;
}

export function listAdmissionOrigins(): AdmissionOrigin[] {
  return loadClinicalVocabularies().admission_origins.filter(
    (entry) => entry.active
  );
}

export function isKnownAdmissionOrigin(code: string): boolean {
  return listAdmissionOrigins().some(
    (entry) => entry.code === code.trim().toUpperCase()
  );
}
