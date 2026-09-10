import { describe, expect, test } from "bun:test";

import { peruReferenceRouter } from "./peru-reference";

describe("el padrón no se edita desde la aplicación", () => {
  /**
   * Un padrón al que se le pueden añadir filas deja de ser un padrón: lo que
   * hay en él es lo que publicó la autoridad, y se cambia reemplazando el
   * fichero versionado en `resources/peru/`.
   *
   * Se comprueba por ausencia, que es lo único que se puede comprobar aquí. Si
   * mañana alguien añade un `create`, esta prueba falla y obliga a discutirlo
   * en vez de a descubrirlo.
   */
  test("solo expone lectura", () => {
    expect(Object.keys(peruReferenceRouter).sort()).toEqual([
      "getEntry",
      "listAllergenGroups",
      "listCatalogs",
      "listEntries",
    ]);
  });

  /**
   * Y tampoco hay `sync`. El anterior salía a descargar de SISPRO en caliente,
   * lo que convertía la disponibilidad de un portal del Estado en
   * disponibilidad del hospital.
   */
  test("y no hay nada que dispare una descarga", () => {
    const names = Object.keys(peruReferenceRouter).join(" ").toLowerCase();
    expect(names).not.toContain("sync");
    expect(names).not.toContain("download");
  });
});
