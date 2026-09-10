/**
 * Qué padrones peruanos existen, de quién son, y de qué fichero salen.
 *
 * Es la contraparte de `rips-sync.ts`, que descargaba catálogos colombianos de
 * SISPRO en caliente. Aquí no hay red: los ficheros están versionados en
 * `resources/peru/` con el sha256 de su original oficial, y por dos razones que
 * no son comodidad.
 *
 * 1. **Una siembra no puede depender de que un portal del Estado esté en pie.**
 *    Mientras se escribía esto, `datos.susalud.gob.pe` no respondía. Un sistema
 *    clínico que no arranca porque un servidor ajeno está caído es un sistema
 *    que no arranca.
 * 2. **Un padrón tiene que poder auditarse.** Con el fichero versionado, quien
 *    dude de un código lo cruza contra el original y contra su checksum. Con
 *    una descarga en caliente, lo que hay en la base es lo que hubiera ese día
 *    en ese servidor, y nadie puede reconstruirlo.
 *
 * La procedencia completa —autoridad, norma, URL, fecha y checksum— está en
 * `resources/peru/PROCEDENCIA.md`.
 */

/** Un nivel del árbol, tal como lo declara el padrón. */
export interface PeruCatalogEntry {
  code: string;
  extra: string | null;
  level: string;
  name: string;
  parentCode: string | null;
}

export interface PeruCatalogSpec {
  authority: string;
  code: string;
  description: string;
  legalBasis: string | null;
  /** Los niveles del árbol, de la raíz hacia abajo. Fija el orden de carga. */
  levels: readonly string[];
  name: string;
  /**
   * sha256 del original oficial. `null` solo en un padrón derivado, que por
   * definición no tiene original que verificar — y por eso es provisional.
   */
  sourceChecksum: string | null;
  /** Ruta relativa a la raíz del repo. */
  sourceFile: string;
  sourceUrl: string;
  status: "official" | "provisional";
  statusReason: string | null;
}

export const PERU_CATALOGS: readonly PeruCatalogSpec[] = [
  {
    authority: "INEI",
    code: "UBIGEO",
    description:
      "Código de Ubicación Geográfica: 25 departamentos, 196 provincias y 1.891 distritos. Sustituye a los 1.124 municipios colombianos de la tabla Municipio de SISPRO.",
    levels: ["department", "province", "district"],
    legalBasis: null,
    name: "UBIGEO — división política del Perú",
    sourceChecksum:
      "d0ea9598a15c6fcb33bdeb8d81a84494403f37075a2f9f102b40868204f155c5",
    sourceFile: "resources/peru/ubigeo-inei-2022.csv",
    sourceUrl:
      "https://www.inei.gob.pe/media/DATOS_ABIERTOS/UBIGEOS/UBIGEOS_2022_1891_distritos.zip",
    status: "official",
    statusReason: null,
  },
  {
    authority: "MINSA",
    code: "CPMS",
    description:
      "Catálogo de Procedimientos Médicos y Sanitarios del Sector Salud: 11.945 procedimientos de uso obligatorio para toda IPRESS e IAFAS del país. Sustituye a CUPS, que es colombiano.",
    levels: ["group", "section", "subsection", "procedure"],
    legalBasis: "RM 550-2023/MINSA (D.S. 024-2005-SA)",
    name: "CPMS — procedimientos médicos y sanitarios",
    sourceChecksum:
      "ef26e92be09948ab883fb37bc347fec6b2f1d0d7166d4932a268ea84985b2ad6",
    sourceFile: "resources/peru/cpms-rm550-2023.csv",
    sourceUrl: "https://files.minsa.gob.pe/s/dKEnmyJcG5HXCHK",
    status: "official",
    statusReason: null,
  },
  {
    authority: "MINSA",
    code: "CIE10",
    description:
      "CIE-10 en la versión que el MINSA declara vigente: 22 capítulos, 210 grupos, 2.051 categorías y 12.639 subcategorías. La clasificación es la de la OMS; lo que cambia es de quién se toma la lista vigente.",
    levels: ["chapter", "group", "category", "subcategory"],
    legalBasis: "RM 447-2024/MINSA (uso y cese de códigos)",
    name: "CIE-10 — diagnósticos",
    sourceChecksum:
      "072fe2c4f05404281f76b661d8f4ca590a581528ae760d775347421f42d15dbe",
    sourceFile: "resources/peru/cie10-minsa.csv",
    sourceUrl: "https://files.minsa.gob.pe/s/szimSEZTwFrQR25",
    status: "official",
    statusReason: null,
  },
  {
    authority: "ISO 3166-1",
    code: "PAIS",
    description:
      "Países con su código numérico ISO 3166-1 y, en `extra`, sus códigos alfa-2 y alfa-3. Es la nacionalidad y el país de nacimiento del paciente.",
    levels: ["country"],
    legalBasis: null,
    name: "Países — ISO 3166-1",
    sourceChecksum: null,
    sourceFile: "resources/peru/paises-iso3166.csv",
    sourceUrl: "https://www.iso.org/iso-3166-country-codes.html",
    status: "provisional",
    statusReason:
      "La norma ISO 3166 es internacional, así que el contenido es correcto. Lo provisional es la vía: la lista se extrajo del catálogo que hacía de puente en vez de tomarse de la publicación de ISO, así que no hay original propio contra el que cruzarla.",
  },
  {
    authority: "OMS (clasificación ATC)",
    code: "ATC",
    description:
      "Sustancias con su código ATC y su Denominación Común Internacional. Es lo que sostiene las tres barreras clínicas —alergia, interacción y techo de dosis—, que razonan sobre el principio activo y no sobre la marca.",
    levels: ["substance"],
    legalBasis: null,
    name: "ATC/DCI — principios activos",
    sourceChecksum: null,
    sourceFile: "resources/peru/sustancias-atc.csv",
    sourceUrl: "https://www.whocc.no/atc_ddd_index/",
    status: "provisional",
    statusReason:
      "La clasificación ATC es de la OMS y no cambia de un país a otro, pero qué sustancias trae esta lista sí: son las 2.105 que conocía el catálogo que se usó como puente, no el petitorio peruano de DIGEMID (GAP-MED-001). Fuera de esta lista el sistema responde «no se comprobó», nunca «no hay problema».",
  },
];

const CATALOGS_BY_CODE = new Map(PERU_CATALOGS.map((c) => [c.code, c]));

export function getPeruCatalog(code: string): PeruCatalogSpec | undefined {
  return CATALOGS_BY_CODE.get(code);
}

/** Cabecera exacta que debe traer cualquier padrón normalizado. */
export const PERU_CATALOG_HEADER = "code;level;parent_code;name;extra";

export class PeruCatalogParseError extends Error {}

/**
 * Lector de CSV entrecomillado (RFC 4180) con `;` de separador.
 *
 * Hace falta uno de verdad y no un `split(";")`: hay procedimientos cuyo nombre
 * oficial **lleva punto y coma** —«…INCLUYE BIOPSIA; NO ESPECIFICADO DE OTRA
 * FORMA»— y van entrecomillados en el fichero. Partir por el separador los
 * rompía en dos y descuadraba la fila. El nombre es el que publica el MINSA:
 * lo que se adapta es el lector, no el dato.
 */
function readDelimitedRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let started = false;

  const endField = () => {
    row.push(field);
    field = "";
    started = true;
  };
  const endRow = () => {
    if (started || row.length > 0 || field.length > 0) {
      endField();
      rows.push(row);
      row = [];
      started = false;
    }
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === ";") {
      endField();
    } else if (char === "\n") {
      endRow();
    } else if (char !== "\r") {
      field += char;
    }
  }
  endRow();

  return rows.filter((cells) => cells.some((cell) => cell.length > 0));
}

/**
 * Lee el CSV normalizado de un padrón.
 *
 * Deliberadamente estricto. Un padrón medio cargado es peor que uno sin cargar:
 * el selector se abre, ofrece opciones, y las que faltan no se distinguen de
 * las que no existen. Así que cualquier fila rota detiene la carga entera en
 * vez de saltarse la fila.
 */
export function parsePeruCatalog(
  spec: PeruCatalogSpec,
  text: string
): PeruCatalogEntry[] {
  const rows = readDelimitedRows(text);
  const header = rows.shift();
  if (header?.join(";") !== PERU_CATALOG_HEADER) {
    throw new PeruCatalogParseError(
      `${spec.code}: la cabecera no es la esperada. Se esperaba «${PERU_CATALOG_HEADER}» y llegó «${header?.join(";") ?? "fichero vacío"}».`
    );
  }

  const levels = new Set(spec.levels);
  const seen = new Set<string>();
  const entries: PeruCatalogEntry[] = [];

  for (const [index, cells] of rows.entries()) {
    const fila = index + 2;
    if (cells.length !== 5) {
      throw new PeruCatalogParseError(
        `${spec.code}, fila ${fila}: se esperaban 5 columnas y llegaron ${cells.length}.`
      );
    }

    const [code, level, parentCode, name, extra] = cells.map((cell) =>
      cell.trim()
    ) as [string, string, string, string, string];

    if (!(code && name)) {
      throw new PeruCatalogParseError(
        `${spec.code}, fila ${fila}: código o nombre vacío.`
      );
    }
    if (!levels.has(level)) {
      throw new PeruCatalogParseError(
        `${spec.code}, fila ${fila}: nivel «${level}» no declarado. Los declarados son ${spec.levels.join(", ")}.`
      );
    }
    if (seen.has(code)) {
      throw new PeruCatalogParseError(
        `${spec.code}, fila ${fila}: el código «${code}» está repetido. Un padrón con códigos duplicados no se puede resolver.`
      );
    }
    seen.add(code);

    entries.push({
      code,
      extra: extra || null,
      level,
      name,
      parentCode: parentCode || null,
    });
  }

  return entries;
}

/**
 * Comprueba que cada entrada cuelga de un padre que existe.
 *
 * Un distrito huérfano no sale en ningún selector —se llega a él bajando por su
 * provincia— así que estaría cargado y no existiría para quien lo busca. Se
 * comprueba aquí, en la carga, y no cuando alguien no encuentra su distrito.
 */
export function findOrphanEntries(
  spec: PeruCatalogSpec,
  entries: readonly PeruCatalogEntry[]
): PeruCatalogEntry[] {
  const codes = new Set(entries.map((entry) => entry.code));
  const rootLevel = spec.levels[0];

  return entries.filter((entry) => {
    if (entry.level === rootLevel) {
      return entry.parentCode !== null;
    }
    return entry.parentCode === null || !codes.has(entry.parentCode);
  });
}
