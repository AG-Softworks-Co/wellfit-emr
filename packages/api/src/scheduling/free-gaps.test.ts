import { describe, expect, test } from "bun:test";

import { type Gappable, mergeContiguous } from "./free-gaps";

/** Cupo de media hora del día de la prueba. */
function slot(
  id: string,
  time: string,
  groupKey = "dr-mendoza",
  minutes = 30
): Gappable {
  const [hours, mins] = time.split(":").map(Number);
  const startAt = new Date(2026, 8, 6, hours ?? 0, mins ?? 0, 0, 0);
  return {
    endAt: new Date(startAt.getTime() + minutes * 60_000),
    groupKey,
    id,
    startAt,
  };
}

function label(gap: { endAt: Date; items: unknown[]; startAt: Date }): string {
  const at = (moment: Date) =>
    `${`${moment.getHours()}`.padStart(2, "0")}:${`${moment.getMinutes()}`.padStart(2, "0")}`;
  return `${at(gap.startAt)}–${at(gap.endAt)} (${gap.items.length})`;
}

describe("cupos seguidos", () => {
  test("cuatro cupos de media hora son una franja de dos horas", () => {
    const merged = mergeContiguous([
      slot("a", "08:00"),
      slot("b", "08:30"),
      slot("c", "09:00"),
      slot("d", "09:30"),
    ]);
    expect(merged.map(label)).toEqual(["08:00–10:00 (4)"]);
  });

  test("la franja se reserva por su primer cupo", () => {
    const merged = mergeContiguous([slot("a", "08:00"), slot("b", "08:30")]);
    expect(merged[0]?.leadId).toBe("a");
  });

  test("un cupo suelto es una franja de un cupo", () => {
    expect(mergeContiguous([slot("a", "08:00")]).map(label)).toEqual([
      "08:00–08:30 (1)",
    ]);
  });

  test("una lista vacía no rompe nada", () => {
    expect(mergeContiguous([])).toEqual([]);
  });
});

describe("lo que parte una franja", () => {
  test("un hueco de media hora la corta en dos", () => {
    const merged = mergeContiguous([
      slot("a", "08:00"),
      slot("b", "08:30"),
      // 09:00–09:30 ocupado: no llega aquí
      slot("d", "09:30"),
    ]);
    expect(merged.map(label)).toEqual(["08:00–09:00 (2)", "09:30–10:00 (1)"]);
  });

  /**
   * Dos huecos a la misma hora de dos médicos distintos no son un rato libre
   * de una hora: son dos ratos de media, y hay que poder elegir con quién.
   */
  test("cada profesional lleva su propia franja", () => {
    const merged = mergeContiguous([
      slot("a", "08:00", "dr-mendoza"),
      slot("b", "08:30", "dr-mendoza"),
      slot("c", "08:00", "dra-perez"),
      slot("d", "08:30", "dra-perez"),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.every((gap) => gap.items.length === 2)).toBe(true);
  });

  /**
   * Una parrilla con descanso entre citas deja minutos muertos que no son un
   * descanso: son el margen del propio cupo, y no deben partir la franja.
   */
  test("un minuto de margen entre cupos no la parte", () => {
    const merged = mergeContiguous([
      slot("a", "08:00", "dr-mendoza", 29),
      slot("b", "08:30"),
    ]);
    expect(merged).toHaveLength(1);
  });

  test("media hora de diferencia sí la parte", () => {
    const merged = mergeContiguous([slot("a", "08:00"), slot("b", "09:00")]);
    expect(merged).toHaveLength(2);
  });
});

describe("orden", () => {
  test("las franjas salen por hora aunque los cupos lleguen mezclados", () => {
    const merged = mergeContiguous([
      slot("tarde", "16:00", "dra-perez"),
      slot("mañana", "08:00", "dr-mendoza"),
      slot("mediodia", "12:00", "dra-perez"),
    ]);
    expect(merged.map((gap) => gap.leadId)).toEqual([
      "mañana",
      "mediodia",
      "tarde",
    ]);
  });

  test("los cupos de una franja quedan en orden", () => {
    const merged = mergeContiguous([
      slot("b", "08:30"),
      slot("a", "08:00"),
      slot("c", "09:00"),
    ]);
    expect(merged[0]?.items.map((item) => item.id)).toEqual(["a", "b", "c"]);
  });
});
