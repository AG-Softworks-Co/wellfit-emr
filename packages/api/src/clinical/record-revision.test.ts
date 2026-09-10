import { describe, expect, test } from "bun:test";

import {
  changedFields,
  computeRevisionHash,
  describeChange,
  describeTransition,
  isTransitionReason,
  type RecordSnapshot,
  type RevisionInput,
  type StoredRevision,
  serializeRevision,
  validateCorrection,
  verifyRevisionChain,
} from "./record-revision";

const MOMENTO = new Date("2026-09-04T10:00:00.000Z");

/*
  OJO CON ESTE `payload`, QUE NO ES UN DESCUIDO.

  Dice `diagnosisType: "principal"`, y «principal» NO es una certeza: es el
  RANGO del diagnostico en el episodio, que en el modelo vive en `rank`. Es el
  unico punto de todo el repositorio donde ese nombre de campo se uso con una
  semantica distinta de la certeza, y se encontro al auditar la 0033.

  Se deja tal cual a proposito, por dos razones:

  1. Esto no es una fila de dominio. `record-revision` encadena instantaneas
     opacas: lo que se prueba aqui es el hash y el diff, no el vocabulario. El
     payload podria decir `{ a: 1 }` y la prueba valdria igual.

  2. Cambiarlo a `diagnosisCertainty: "PRESUNTIVO"` seria inventar que alguien
     quiso decir certeza cuando escribio «principal». No consta que lo quisiera.

  Lo que si consta es que el nombre `diagnosisType` invitaba a las dos lecturas
  —tipo/rango y certeza— y que por eso se renombro. Este fixture es la prueba
  documental de esa ambiguedad; borrarla seria borrar el motivo del cambio.
*/
const revision = (overrides: Partial<RevisionInput> = {}): RevisionInput => ({
  changeReason: null,
  entityId: "dx-1",
  entityType: "diagnosis",
  occurredAt: MOMENTO,
  payload: { code: "J45", description: "Asma", diagnosisType: "principal" },
  previousHashSha256: null,
  revisionNo: 1,
  ...overrides,
});

async function chain(
  entries: { changeReason: string | null; payload: RecordSnapshot }[]
): Promise<StoredRevision[]> {
  const stored: StoredRevision[] = [];
  let previous: string | null = null;
  let index = 1;
  for (const entry of entries) {
    const input = revision({
      changeReason: entry.changeReason,
      payload: entry.payload,
      previousHashSha256: previous,
      revisionNo: index,
    });
    const hash = await computeRevisionHash(input);
    stored.push({
      changeReason: input.changeReason,
      entityId: input.entityId,
      entityType: input.entityType,
      hashSha256: hash,
      occurredAt: input.occurredAt,
      payload: input.payload,
      previousHashSha256: input.previousHashSha256,
      revisionNo: input.revisionNo,
    });
    previous = hash;
    index += 1;
  }
  return stored;
}

describe("serialización estable", () => {
  test("el orden en que se construye el objeto no cambia el hash", async () => {
    // Si el hash dependiera del orden de las claves, la cadena no serviría
    // para detectar nada: dos revisiones idénticas diferirían.
    const a = await computeRevisionHash(
      revision({ payload: { code: "J45", description: "Asma" } })
    );
    const b = await computeRevisionHash(
      revision({ payload: { description: "Asma", code: "J45" } })
    );
    expect(a).toBe(b);
  });

  test("null y ausente se serializan igual", () => {
    const conNull = serializeRevision(
      revision({ payload: { code: "J45", rank: null } })
    );
    const conUndefined = serializeRevision(
      revision({ payload: { code: "J45", rank: undefined } })
    );
    expect(conNull).toBe(conUndefined);
  });

  test("cambiar un valor cambia el hash", async () => {
    const antes = await computeRevisionHash(
      revision({ payload: { code: "J45" } })
    );
    const despues = await computeRevisionHash(
      revision({ payload: { code: "J46" } })
    );
    expect(antes).not.toBe(despues);
  });

  test("el motivo forma parte del hash", async () => {
    const sin = await computeRevisionHash(revision({ changeReason: null }));
    const con = await computeRevisionHash(
      revision({ changeReason: "Error de digitación" })
    );
    expect(sin).not.toBe(con);
  });
});

describe("una corrección exige motivo", () => {
  test("sin motivo se rechaza", () => {
    const error = validateCorrection(null, ["code"]);
    expect(error?.code).toBe("REASON_REQUIRED");
    expect(error?.message).toContain("valor anterior");
  });

  test("un motivo de relleno se rechaza", () => {
    expect(validateCorrection("...", ["code"])?.code).toBe("REASON_TOO_SHORT");
    expect(validateCorrection("  x  ", ["code"])?.code).toBe(
      "REASON_TOO_SHORT"
    );
  });

  test("un motivo real pasa", () => {
    expect(
      validateCorrection("Error de digitación en el código", ["code"])
    ).toBeNull();
  });

  test("sin cambios no se escribe revisión, aunque venga motivo", () => {
    // Reenviar el formulario sin tocar nada no debe ensuciar la historia con
    // revisiones vacías.
    const error = validateCorrection("Reviso el registro", []);
    expect(error?.code).toBe("NO_CHANGES");
  });
});

describe("qué cambió", () => {
  test("detecta solo los campos distintos", () => {
    expect(
      changedFields(
        { code: "J45", description: "Asma", rank: 1 },
        { code: "J46", description: "Asma", rank: 2 }
      )
    ).toEqual(["code", "rank"]);
  });

  test("un número y su texto no cuentan como cambio", () => {
    // El formulario devuelve strings; la fila devuelve números.
    expect(changedFields({ rank: 1 }, { rank: "1" })).toEqual([]);
  });

  test("pasar de null a vacío tampoco es un cambio", () => {
    expect(changedFields({ valueText: null }, { valueText: "" })).toEqual([]);
  });

  test("un campo nuevo cuenta como cambio", () => {
    expect(changedFields({ code: "J45" }, { code: "J45", rank: 2 })).toEqual([
      "rank",
    ]);
  });
});

describe("verificación de la cadena", () => {
  test("una cadena intacta no reporta problemas", async () => {
    const revisiones = await chain([
      { changeReason: null, payload: { code: "J45" } },
      { changeReason: "Error de digitación", payload: { code: "J46" } },
      { changeReason: "Se precisa el diagnóstico", payload: { code: "J450" } },
    ]);
    expect(await verifyRevisionChain(revisiones)).toEqual([]);
  });

  test("editar una revisión pasada se detecta", async () => {
    const revisiones = await chain([
      { changeReason: null, payload: { code: "J45" } },
      { changeReason: "Error de digitación", payload: { code: "J46" } },
    ]);
    // Alguien reescribe el valor original en la base de datos.
    const manipulada = revisiones.map((item, index) =>
      index === 0 ? { ...item, payload: { code: "I10" } } : item
    );
    const problemas = await verifyRevisionChain(manipulada);
    expect(problemas.some((p) => p.code === "HASH_MISMATCH")).toBe(true);
  });

  test("borrar una revisión intermedia se detecta", async () => {
    const revisiones = await chain([
      { changeReason: null, payload: { code: "J45" } },
      { changeReason: "Error de digitación", payload: { code: "J46" } },
      { changeReason: "Se precisa el diagnóstico", payload: { code: "J450" } },
    ]);
    const problemas = await verifyRevisionChain([
      revisiones[0] as StoredRevision,
      revisiones[2] as StoredRevision,
    ]);
    expect(problemas.some((p) => p.code === "SEQUENCE_GAP")).toBe(true);
    expect(problemas.some((p) => p.code === "BROKEN_LINK")).toBe(true);
  });

  test("el orden en que llegan las revisiones no altera el resultado", async () => {
    const revisiones = await chain([
      { changeReason: null, payload: { code: "J45" } },
      { changeReason: "Error de digitación", payload: { code: "J46" } },
    ]);
    expect(await verifyRevisionChain([...revisiones].reverse())).toEqual([]);
  });

  test("un registro sin correcciones tiene cadena válida de una revisión", async () => {
    const revisiones = await chain([
      { changeReason: null, payload: { code: "J45" } },
    ]);
    expect(await verifyRevisionChain(revisiones)).toEqual([]);
  });
});

describe("redacción del cambio", () => {
  test("un solo campo", () => {
    expect(describeChange(["code"])).toBe("Se corrigió código");
  });

  test("varios campos se enumeran", () => {
    expect(describeChange(["code", "description"])).toBe(
      "Se corrigieron código y descripción"
    );
  });

  test("un campo sin etiqueta se muestra tal cual", () => {
    expect(describeChange(["campoRaro"])).toContain("campoRaro");
  });
});

describe("una transición de flujo no es una corrección", () => {
  test("el motivo lo redacta el sistema, en castellano", () => {
    // Los estados se guardan en inglés; este texto lo lee una persona. El valor
    // crudo no se pierde: sigue en el payload de la revisión.
    expect(describeTransition("requested", "completed")).toBe(
      "Cambio de estado: Solicitada → Respondida"
    );
  });

  test("un estado desconocido se muestra tal cual en vez de ocultarse", () => {
    expect(describeTransition("requested", "raro")).toContain("raro");
  });

  test("se distingue de una corrección por su prefijo", () => {
    expect(
      isTransitionReason(describeTransition("requested", "completed"))
    ).toBe(true);
    expect(isTransitionReason("Error de digitación en el código")).toBe(false);
    expect(isTransitionReason(null)).toBe(false);
  });
});
