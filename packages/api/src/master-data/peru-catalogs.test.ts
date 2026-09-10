import { describe, expect, test } from "bun:test";
import { readPeruCatalogFile } from "../services/peru-catalog-sync";
import {
  findOrphanEntries,
  getPeruCatalog,
  PERU_CATALOG_HEADER,
  PERU_CATALOGS,
  PeruCatalogParseError,
  parsePeruCatalog,
} from "./peru-catalogs";

const SHA256 = /^[0-9a-f]{64}$/;
const NIVEL_NO_DECLARADO = /nivel «region» no declarado/;
const REPETIDO = /repetido/;
const CINCO_COLUMNAS = /5 columnas/;
const NOMBRE_VACIO = /código o nombre vacío/;

/** Falla la prueba, no el tipo: un padrón que falta es un defecto, no un `any`. */
function requireCatalog(code: string) {
  const spec = getPeruCatalog(code);
  if (!spec) {
    throw new Error(`El padrón ${code} tiene que estar declarado.`);
  }
  return spec;
}

const UBIGEO = requireCatalog("UBIGEO");

function csv(...filas: string[]): string {
  return [PERU_CATALOG_HEADER, ...filas].join("\n");
}

describe("declaración de los padrones", () => {
  test("cada padrón dice de quién es y de dónde salió", () => {
    for (const spec of PERU_CATALOGS) {
      expect(spec.authority.length).toBeGreaterThan(0);
      expect(spec.sourceUrl).toStartWith("https://");
      expect(spec.sourceFile).toStartWith("resources/peru/");
      expect(spec.levels.length).toBeGreaterThan(0);
    }
  });

  /**
   * El checksum es lo que permite cruzar el normalizado contra lo que publicó
   * la autoridad. Un padrón oficial sin él no se puede auditar, y uno derivado
   * no tiene original que verificar — por eso es provisional y lo explica.
   */
  test("oficial exige checksum; provisional exige explicación", () => {
    for (const spec of PERU_CATALOGS) {
      if (spec.status === "official") {
        expect(spec.sourceChecksum).toMatch(SHA256);
        expect(spec.statusReason).toBeNull();
      } else {
        expect(spec.statusReason?.length ?? 0).toBeGreaterThan(40);
      }
    }
  });

  /**
   * Las barreras clínicas razonan sobre el principio activo. Si el padrón ATC
   * desapareciera, seguirían respondiendo — «no se comprobó» a todo—, que es
   * un fallo silencioso y por eso se fija aquí.
   */
  test("el padrón que sostiene las barreras clínicas existe", () => {
    const atc = requireCatalog("ATC");
    expect(atc.levels).toEqual(["substance"]);
    const entries = parsePeruCatalog(atc, readPeruCatalogFile(atc));
    const codigos = new Set(entries.map((entry) => entry.code));
    // Las tres que usan los catálogos de interacción y de dosis máxima.
    expect(codigos.has("B01AA03")).toBe(true);
    expect(codigos.has("M01AE01")).toBe(true);
    expect(codigos.has("N02BE01")).toBe(true);
  });
});

describe("lectura del fichero normalizado", () => {
  test("lee código, nivel, padre, nombre y extra", () => {
    const entries = parsePeruCatalog(
      UBIGEO,
      csv(
        "15;department;;LIMA;",
        "1501;province;15;LIMA;",
        "150101;district;1501;LIMA;LIMA"
      )
    );

    expect(entries).toHaveLength(3);
    expect(entries[2]).toEqual({
      code: "150101",
      extra: "LIMA",
      level: "district",
      name: "LIMA",
      parentCode: "1501",
    });
    expect(entries[0]?.parentCode).toBeNull();
  });

  /*
    Todo lo que sigue detiene la carga entera en vez de saltarse la fila. Un
    padron a medias es peor que uno sin cargar: el selector se abre, ofrece
    opciones, y lo que falta no se distingue de lo que no existe.
  */
  test("una cabecera distinta se rechaza", () => {
    expect(() =>
      parsePeruCatalog(UBIGEO, "codigo,nivel\n15,department")
    ).toThrow(PeruCatalogParseError);
  });

  test("un nivel no declarado se rechaza", () => {
    expect(() => parsePeruCatalog(UBIGEO, csv("15;region;;LIMA;"))).toThrow(
      NIVEL_NO_DECLARADO
    );
  });

  test("un código repetido se rechaza", () => {
    expect(() =>
      parsePeruCatalog(
        UBIGEO,
        csv("15;department;;LIMA;", "15;department;;OTRO;")
      )
    ).toThrow(REPETIDO);
  });

  test("una fila con columnas de menos se rechaza", () => {
    expect(() => parsePeruCatalog(UBIGEO, csv("15;department;;LIMA"))).toThrow(
      CINCO_COLUMNAS
    );
  });

  test("un nombre vacío se rechaza", () => {
    expect(() => parsePeruCatalog(UBIGEO, csv("15;department;;;"))).toThrow(
      NOMBRE_VACIO
    );
  });
});

describe("integridad del árbol", () => {
  test("una entrada cuyo padre no existe se detecta", () => {
    const huerfanos = findOrphanEntries(
      UBIGEO,
      parsePeruCatalog(
        UBIGEO,
        csv("15;department;;LIMA;", "150101;district;9999;INVENTADO;")
      )
    );

    expect(huerfanos.map((entry) => entry.code)).toEqual(["150101"]);
  });

  test("la raíz no puede colgar de nadie", () => {
    const huerfanos = findOrphanEntries(
      UBIGEO,
      parsePeruCatalog(UBIGEO, csv("15;department;99;LIMA;"))
    );

    expect(huerfanos).toHaveLength(1);
  });
});

/**
 * Estas van contra los ficheros de verdad, no contra un ejemplo.
 *
 * Es lo único que puede decir que el padrón versionado sigue siendo el que se
 * declaró: un fichero se puede regenerar mal o quedarse a medias en un merge, y
 * ninguna prueba de esquema lo notaría.
 */
describe("los padrones versionados", () => {
  test.each(
    PERU_CATALOGS.map((spec) => [spec.code, spec] as const)
  )("%s se lee entero y sin huérfanos", (_code, spec) => {
    const entries = parsePeruCatalog(spec, readPeruCatalogFile(spec));
    expect(entries.length).toBeGreaterThan(0);
    expect(findOrphanEntries(spec, entries)).toHaveLength(0);
  });

  /**
   * Las cifras del padrón oficial, fijadas. Si el INEI publica una división
   * política nueva, esta prueba falla y obliga a decirlo en la documentación en
   * vez de que el número cambie en silencio.
   */
  test("UBIGEO trae la división política completa del Perú", () => {
    const entries = parsePeruCatalog(UBIGEO, readPeruCatalogFile(UBIGEO));
    const porNivel = (level: string) =>
      entries.filter((entry) => entry.level === level).length;

    expect(porNivel("department")).toBe(25);
    expect(porNivel("province")).toBe(196);
    expect(porNivel("district")).toBe(1891);
  });

  test("Lima Metropolitana tiene sus 43 distritos", () => {
    const entries = parsePeruCatalog(UBIGEO, readPeruCatalogFile(UBIGEO));
    const lima = entries.filter(
      (entry) => entry.level === "district" && entry.parentCode === "1501"
    );

    expect(lima).toHaveLength(43);
    expect(lima.map((entry) => entry.name)).toContain("MIRAFLORES");
  });

  test("el catálogo de procedimientos es el peruano, no CUPS", () => {
    const cpms = requireCatalog("CPMS");
    const entries = parsePeruCatalog(cpms, readPeruCatalogFile(cpms));

    expect(entries.filter((entry) => entry.level === "procedure")).toHaveLength(
      11_945
    );
    expect(cpms.legalBasis).toContain("RM 550-2023");
  });

  test("la CIE-10 trae los 22 capítulos de la clasificación", () => {
    const cie = requireCatalog("CIE10");
    const entries = parsePeruCatalog(cie, readPeruCatalogFile(cie));

    expect(entries.filter((entry) => entry.level === "chapter")).toHaveLength(
      22
    );
    // La diabetes tiene que poder codificarse: es la comprobación más barata de
    // que el fichero no se cortó a la mitad del alfabeto.
    expect(entries.some((entry) => entry.code === "E119")).toBe(true);
  });
});
