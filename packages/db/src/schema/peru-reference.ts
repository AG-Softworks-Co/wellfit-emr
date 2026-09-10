/**
 * Padrones oficiales peruanos.
 *
 * Sustituye a `rips_reference_*`, que servía catálogos colombianos de SISPRO:
 * 1.124 municipios que no existen en Perú, 13.640 procedimientos CUPS y una
 * CIE-10 tomada de otro país. Aquí cada fila viene de un fichero publicado por
 * la autoridad peruana, versionado en `resources/peru/` con su sha256.
 *
 * **Por qué una sola tabla para tres padrones distintos.** UBIGEO, CPMS y
 * CIE-10 son los tres **árboles** —departamento›provincia›distrito,
 * grupo›sección›subsección›procedimiento, capítulo›grupo›categoría›subcategoría—
 * y se recorren igual: baja un nivel, busca por nombre, resuelve el padre. Darle
 * a cada uno su tabla obligaría a escribir tres veces el mismo recorrido y a
 * mantener tres pantallas de catálogo.
 *
 * **Lo que esta tabla no es:** un sitio donde escribir códigos. Nadie inserta
 * aquí desde la aplicación; solo la ingesta desde el fichero oficial. Un padrón
 * al que se le pueden añadir filas a mano deja de ser un padrón.
 */

import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull();

const updatedAt = () =>
  integer("updated_at", { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull();

/**
 * Un padrón: quién lo publica, con qué norma, y desde qué fichero se cargó.
 *
 * `authority` y `legalBasis` no son adorno documental. Son la diferencia entre
 * «este código lo dice el MINSA» y «este código lo escribió alguien»: la
 * pantalla los enseña, y un catálogo sin autoridad declarada se marca como
 * provisional para que nadie lo confunda con uno oficial.
 */
export const peruReferenceCatalog = sqliteTable(
  "peru_reference_catalog",
  {
    id: integer("id").primaryKey(),
    /** Código estable del padrón: `UBIGEO`, `CPMS`, `CIE10`. */
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    description: text("description"),
    /** INEI, MINSA, DIGEMID, SUSALUD… o `PROVISIONAL` si aún no tiene dueño. */
    authority: text("authority").notNull(),
    /** La norma que lo aprueba, cuando la hay: «RM 550-2023/MINSA». */
    legalBasis: text("legal_basis"),
    /** De dónde se descargó el original. Verificable por cualquiera. */
    sourceUrl: text("source_url"),
    /** Fichero versionado en `resources/peru/` del que salió esta carga. */
    sourceFile: text("source_file"),
    /** sha256 del **original oficial**, no del normalizado. */
    sourceChecksum: text("source_checksum"),
    /**
     * `official` cuando cada fila viene de un padrón publicado; `provisional`
     * cuando es un listado que hace de puente mientras el oficial no llega.
     * La pantalla debe poder decirlo: un puente que se presenta como padrón
     * es peor que un hueco.
     */
    status: text("status").notNull().default("official"),
    /** Por qué es provisional, si lo es. Vacío en los oficiales. */
    statusReason: text("status_reason"),
    entryCount: integer("entry_count").default(0).notNull(),
    lastLoadedAt: integer("last_loaded_at", { mode: "timestamp_ms" }),
    isActive: integer("is_active", { mode: "boolean" }).default(true).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("peru_ref_catalog_active_idx").on(table.isActive),
    index("peru_ref_catalog_authority_idx").on(table.authority),
  ]
);

/**
 * Una entrada del padrón, en la forma común a los tres.
 *
 * `parentCode` guarda el código del padre y **no** una clave foránea a `id`: un
 * padrón se recarga entero desde su fichero, y una foránea a un identificador
 * que cambia en cada carga obligaría a reconstruir el árbol en vez de volcarlo.
 * El padre se referencia por lo único que es estable: su código oficial.
 */
export const peruReferenceEntry = sqliteTable(
  "peru_reference_entry",
  {
    id: integer("id").primaryKey(),
    catalogId: integer("catalog_id")
      .notNull()
      .references(() => peruReferenceCatalog.id),
    /** Repetido a propósito: casi toda consulta filtra por padrón y código. */
    catalogCode: text("catalog_code").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    /** `district`, `procedure`, `subcategory`… El nivel dentro del árbol. */
    level: text("level").notNull(),
    parentCode: text("parent_code"),
    /** El dato extra que trae el padrón: la capital legal de un distrito. */
    extra: text("extra"),
    enabled: integer("enabled", { mode: "boolean" }).default(true).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("peru_ref_entry_catalog_code_unique_idx").on(
      table.catalogCode,
      table.code
    ),
    index("peru_ref_entry_catalog_level_idx").on(
      table.catalogCode,
      table.level
    ),
    index("peru_ref_entry_parent_idx").on(table.catalogCode, table.parentCode),
    index("peru_ref_entry_name_idx").on(table.catalogCode, table.name),
  ]
);
