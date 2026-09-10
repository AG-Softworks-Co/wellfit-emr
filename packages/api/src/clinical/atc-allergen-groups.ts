import { sql as sqlRaw } from "drizzle-orm";

import type { Db } from "../context";

/**
 * Catalogo de alergenos farmacologicos: subgrupos ATC de cuarto nivel.
 *
 * No hay una tabla de grupos ATC en el sistema —el padron de sustancias trae el
 * codigo, no la clasificacion— asi que el catalogo de alergenos **se deriva del
 * propio padron**: los 234 subgrupos que de hecho aparecen en sus 2.105
 * sustancias. Un grupo sobre el que no se puede prescribir tampoco tiene
 * sentido como alergeno.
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
  /**
   * Sustancias del padron que caen en el grupo.
   *
   * Antes contaba **presentaciones comerciales** —4.139 cajas de omeprazol—,
   * que decia mas del mercado colombiano que del grupo. Contar sustancias dice
   * lo que de verdad importa aqui: de cuantos principios activos distintos
   * hablamos al marcar esta alergia.
   */
  substanceCount: number;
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
 * con veinte sustancias se prescribe mas que uno con una.
 */
export function compareAllergenGroups(
  left: AllergenGroup,
  right: AllergenGroup
): number {
  const named = Number(Boolean(right.label)) - Number(Boolean(left.label));
  if (named !== 0) {
    return named;
  }
  return right.substanceCount - left.substanceCount;
}

/**
 * Consulta que deriva los subgrupos del catalogo de medicamentos.
 *
 * El alias es `atc_group` y no `code` a proposito: la tabla ya tiene una columna
 * llamada `code`, y SQLite resuelve el `GROUP BY` contra la columna antes que
 * contra el alias. Con `code` la consulta no agrupaba nada y devolvia un «grupo»
 * por fila, sin fallar. El padron cambio de pais; la trampa es la misma.
 *
 * El `GLOB` sobre el codigo completo descarta lo que no sea ATC antes de
 * recortarlo: un campo vacio recortado a cuatro caracteres seria un grupo
 * inexistente que apareceria en la lista como si fuera real.
 */
export const ALLERGEN_GROUPS_QUERY = `
  SELECT substr(code, 1, 4) AS atc_group,
         count(*) AS substance_count,
         group_concat(DISTINCT name) AS substances
  FROM peru_reference_entry
  WHERE catalog_code = 'ATC'
    AND enabled = 1
    AND code GLOB '[A-V][0-9][0-9][A-Z][A-Z][0-9][0-9]'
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
        substanceCount: Number(row.substance_count ?? 0),
        substances: String(row.substances ?? "")
          .split(",")
          .map((substance) => substance.trim())
          .filter((substance) => substance.length > 0)
          .sort(),
      };
    })
    .sort(compareAllergenGroups);
}

/*
  El catalogo agregado, y su cache.
  ---------------------------------
  Vivian en el router de catalogos, que era el unico que los usaba. Ahora los
  necesitan dos —el de padrones y el de registros clinicos, para recodificar
  alergias— y reconstruirlos en cada uno daria dos agregaciones del mismo dato
  y, peor, dos caches que podrian discrepar: la pantalla propondria un grupo que
  el cotejo no reconoce. Viven aqui, junto a la consulta que los produce.
*/

/**
 * El tipo minimo que hace falta para agregar el catalogo.
 *
 * `Pick` sobre el cliente real en vez de una firma escrita a mano: la escrita a
 * mano aceptaba `unknown` y dejaba de encajar con el cliente de verdad en cuanto
 * otro router intentaba pasarlo.
 */
type AllergenGroupReader = Pick<Db, "run">;

export async function buildAllergenGroups(
  db: AllergenGroupReader
): Promise<AllergenGroup[]> {
  const result = (await db.run(sqlRaw.raw(ALLERGEN_GROUPS_QUERY))) as {
    rows: Record<string, unknown>[];
  };
  return toAllergenGroups(result.rows);
}

/**
 * Se cachea porque el padron no cambia mientras el servidor esta arriba: se
 * carga con `sync-peru-catalogs`, con el servidor parado. Recorrer 2.105
 * sustancias en cada pulsacion de la busqueda de alergias seria pagar por un
 * dato que no se mueve.
 */
let allergenGroupCache: AllergenGroup[] | null = null;

export function invalidateAllergenGroupCache(): void {
  allergenGroupCache = null;
}

export async function loadAllergenGroups(
  db: AllergenGroupReader
): Promise<AllergenGroup[]> {
  if (!allergenGroupCache) {
    allergenGroupCache = await buildAllergenGroups(db);
  }
  return allergenGroupCache;
}
