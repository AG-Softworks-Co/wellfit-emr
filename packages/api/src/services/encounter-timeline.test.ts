import { describe, expect, test } from "bun:test";

import {
  type ClinicalRecordIndexEntry,
  partitionByEncounter,
} from "./clinical-record-index";

const entrada = (
  entityId: string,
  encounterId: string | null
): ClinicalRecordIndexEntry => ({
  chronologyDate: new Date("2026-09-01T10:00:00.000Z"),
  entityId,
  entityType: "diagnosis",
  hashSha256: null,
  metadata: { encounterId },
  status: "active",
  title: `Registro ${entityId}`,
  versionId: null,
  versionNo: null,
});

describe("cronología de un episodio", () => {
  test("conserva solo lo que pertenece al episodio", () => {
    const { ofEncounter } = partitionByEncounter(
      [entrada("a", "enc-1"), entrada("b", "enc-2"), entrada("c", "enc-1")],
      "enc-1"
    );
    expect(ofEncounter.map((entry) => entry.entityId)).toEqual(["a", "c"]);
  });

  test("cuenta lo que deja fuera, no lo esconde", () => {
    // Es lo que permite que la pantalla diga «hay más historia en otro sitio».
    // Sin ese número, filtrar en silencio haría pasar una parte por el todo.
    const { unlinkedCount } = partitionByEncounter(
      [entrada("a", "enc-1"), entrada("b", "enc-2"), entrada("c", null)],
      "enc-1"
    );
    expect(unlinkedCount).toBe(2);
  });

  test("un registro sin episodio no se atribuye al episodio abierto", () => {
    const { ofEncounter } = partitionByEncounter([entrada("a", null)], "enc-1");
    expect(ofEncounter).toEqual([]);
  });

  test("un episodio sin registros propios se distingue de un paciente vacío", () => {
    const soloDeOtro = partitionByEncounter([entrada("a", "enc-2")], "enc-1");
    expect(soloDeOtro.ofEncounter).toEqual([]);
    expect(soloDeOtro.unlinkedCount).toBe(1);

    const pacienteVacio = partitionByEncounter([], "enc-1");
    expect(pacienteVacio.ofEncounter).toEqual([]);
    expect(pacienteVacio.unlinkedCount).toBe(0);
  });

  test("no confunde el identificador del episodio con el de la entrada", () => {
    // `entityId` y `encounterId` son ambos cadenas; filtrar por el campo
    // equivocado devolvería resultados plausibles pero incorrectos.
    const { ofEncounter } = partitionByEncounter(
      [entrada("enc-1", "enc-2")],
      "enc-1"
    );
    expect(ofEncounter).toEqual([]);
  });
});
