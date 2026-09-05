/**
 * Catalogo de alergenos farmacologicos: subgrupos ATC de cuarto nivel.
 *
 * No hay una tabla de grupos ATC en el sistema —el catalogo de medicamentos
 * trae el codigo, no la clasificacion— asi que el catalogo de alergenos **se
 * deriva del propio catalogo de medicamentos**: los 234 subgrupos que de hecho
 * aparecen en las 156.552 entradas con ATC valido. Un grupo que no puede
 * prescribirse tampoco tiene sentido como alergeno.
 *
 * **Como se busca.** El medico no piensa en `J01C`: piensa en «penicilina», que
 * es lo que le dijo el paciente. Por eso cada grupo se indexa por las
 * sustancias que contiene —AMOXICILINA, BENZILPENICILINA, AMPICILINA...— y
 * escribir «penicilina» encuentra el grupo. Lo que se guarda es el codigo; lo
 * que se busca es la palabra.
 *
 * **Las etiquetas.** Los nombres oficiales de los 234 subgrupos no estan en
 * ninguna tabla de la que dispongamos. Aqui se declaran a mano los grupos con
 * relevancia alergologica conocida, y para el resto la etiqueta queda en
 * `null`: la pantalla muestra entonces las sustancias reales del grupo, que es
 * un dato verificable, en vez de un nombre inventado que pareceria oficial.
 */

/** Nombres declarados a mano. Un grupo ausente no es un error: no tiene nombre aun. */
export const ATC_GROUP_LABELS: Readonly<Record<string, string>> = {
  A02B: "Antiulcerosos (omeprazol, ranitidina)",
  A10A: "Insulinas y analogos",
  A10B: "Antidiabeticos orales",
  B01A: "Antitromboticos (heparinas, warfarina)",
  C09A: "IECA (captopril, enalapril)",
  C09C: "Antagonistas de angiotensina II",
  C10A: "Hipolipemiantes (estatinas)",
  H02A: "Corticoides sistemicos",
  J01A: "Tetraciclinas",
  J01B: "Anfenicoles (cloranfenicol)",
  J01C: "Penicilinas",
  J01D: "Otros betalactamicos (cefalosporinas, carbapenemicos)",
  J01E: "Sulfonamidas y trimetoprima",
  J01F: "Macrolidos y lincosamidas",
  J01G: "Aminoglucosidos",
  J01M: "Quinolonas",
  J01X: "Otros antibacterianos (vancomicina, colistina, nitrofurantoina)",
  J02A: "Antimicoticos sistemicos",
  J04A: "Antituberculosos",
  J05A: "Antivirales sistemicos",
  L04A: "Inmunosupresores",
  M01A: "Antiinflamatorios no esteroideos (AINE)",
  M04A: "Antigotosos (alopurinol)",
  N01A: "Anestesicos generales",
  N01B: "Anestesicos locales",
  N02A: "Opioides",
  N02B: "Analgesicos y antipireticos (acido acetilsalicilico, paracetamol)",
  N03A: "Antiepilepticos (carbamazepina, fenitoina, lamotrigina)",
  N05B: "Ansioliticos (benzodiazepinas)",
  P01A: "Antiprotozoarios (metronidazol)",
  P01B: "Antimalaricos",
  R06A: "Antihistaminicos sistemicos",
  V08A: "Medios de contraste yodados",
  V08C: "Medios de contraste para resonancia magnetica",
};

export interface AllergenGroup {
  /** Subgrupo ATC de cuarto nivel: `J01C`. */
  code: string;
  /** Nombre declarado, o `null` si el grupo aun no tiene uno. */
  label: string | null;
  /** Numero de presentaciones del catalogo que caen en el grupo. */
  medicationCount: number;
  /** Sustancias del grupo, para buscar y para mostrar. */
  substances: string[];
}

const DIACRITICS = /\p{Diacritic}/gu;

/** Sin acentos ni mayusculas: «Penicilina» y «PENICILINA» son la misma busqueda. */
export function normalizeSearch(value: string): string {
  return value.normalize("NFD").replace(DIACRITICS, "").trim().toUpperCase();
}

/**
 * Filtra por codigo, por nombre declarado o por sustancia contenida.
 *
 * Buscar por sustancia es el punto entero: el paciente dice «penicilina» y el
 * grupo que hay que guardar se llama `J01C`.
 */
export function matchesAllergenSearch(
  group: AllergenGroup,
  search: string
): boolean {
  const term = normalizeSearch(search);
  if (term.length === 0) {
    return true;
  }
  if (group.code.includes(term)) {
    return true;
  }
  if (group.label && normalizeSearch(group.label).includes(term)) {
    return true;
  }
  return group.substances.some((substance) =>
    normalizeSearch(substance).includes(term)
  );
}

/**
 * Ordena poniendo delante los grupos con nombre declarado.
 *
 * Un grupo nombrado es uno que alguien reviso; ante una busqueda ambigua es el
 * que conviene ofrecer primero. Dentro de cada mitad manda el tamano: un grupo
 * con 4.139 presentaciones se prescribe mas que uno con tres.
 */
export function compareAllergenGroups(
  left: AllergenGroup,
  right: AllergenGroup
): number {
  const named = Number(Boolean(right.label)) - Number(Boolean(left.label));
  if (named !== 0) {
    return named;
  }
  return right.medicationCount - left.medicationCount;
}

/**
 * Consulta que deriva los subgrupos del catalogo de medicamentos.
 *
 * El alias es `atc_group` y no `code` a proposito: `rips_reference_entry` ya
 * tiene una columna llamada `code`, y SQLite resuelve el `GROUP BY` contra la
 * columna antes que contra el alias. Con `code` la consulta no agrupaba nada y
 * devolvia 156.552 «grupos» de una fila cada uno, sin fallar.
 *
 * El `GLOB` sobre el codigo completo descarta lo que no sea ATC antes de
 * recortarlo: un campo vacio recortado a cuatro caracteres seria un grupo
 * inexistente que apareceria en la lista como si fuera real.
 */
export const ALLERGEN_GROUPS_QUERY = `
  SELECT substr(json_extract(extra_data, '$.Extra_II'), 1, 4) AS atc_group,
         count(*) AS medication_count,
         group_concat(DISTINCT json_extract(extra_data, '$.Extra_III')) AS substances
  FROM rips_reference_entry
  WHERE table_name = 'CatalogoCUMs'
    AND enabled = 1
    AND json_extract(extra_data, '$.Extra_II') GLOB '[A-V][0-9][0-9][A-Z][A-Z][0-9][0-9]'
  GROUP BY atc_group
`;

/** Convierte las filas agregadas en el catalogo que consume la pantalla. */
export function toAllergenGroups(
  rows: Record<string, unknown>[]
): AllergenGroup[] {
  return rows
    .map((row) => {
      const code = String(row.atc_group ?? "");
      return {
        code,
        label: ATC_GROUP_LABELS[code] ?? null,
        medicationCount: Number(row.medication_count ?? 0),
        substances: String(row.substances ?? "")
          .split(",")
          .map((substance) => substance.trim())
          .filter((substance) => substance.length > 0)
          .sort(),
      };
    })
    .sort(compareAllergenGroups);
}
