import { describe, expect, test } from "bun:test";

import { assignLanes, minutesOfDay, type TimelineItem } from "./timeline-lanes";

/** «07:00» → minutos desde medianoche. */
function at(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

function item(id: string, from: string, to: string): TimelineItem {
  return { endMinutes: at(to), id, startMinutes: at(from) };
}

/** Devuelve «id:carril/total» para leer el reparto de un vistazo. */
function layout(items: TimelineItem[]): string[] {
  return assignLanes(items).map(
    (placed) => `${placed.item.id}:${placed.lane}/${placed.laneCount}`
  );
}

describe("sin solapes", () => {
  test("una sola cita ocupa el ancho entero", () => {
    expect(layout([item("a", "08:00", "08:30")])).toEqual(["a:0/1"]);
  });

  test("dos citas consecutivas comparten carril", () => {
    expect(
      layout([item("a", "08:00", "08:30"), item("b", "08:30", "09:00")])
    ).toEqual(["a:0/1", "b:0/1"]);
  });

  /** El fin es exclusivo: acabar a las 08:00 y empezar a las 08:00 no es pisar. */
  test("tocarse en el borde no es solaparse", () => {
    const placed = assignLanes([
      item("a", "08:00", "09:00"),
      item("b", "09:00", "10:00"),
    ]);
    expect(placed.every((entry) => entry.laneCount === 1)).toBe(true);
  });

  test("una lista vacía no rompe nada", () => {
    expect(assignLanes([])).toEqual([]);
  });
});

describe("con solapes", () => {
  test("dos citas a la misma hora se reparten en dos carriles", () => {
    expect(
      layout([item("a", "08:00", "08:30"), item("b", "08:00", "08:30")])
    ).toEqual(["a:0/2", "b:1/2"]);
  });

  test("seis profesionales a las siete dan seis carriles", () => {
    const placed = assignLanes(
      Array.from({ length: 6 }, (_, index) =>
        item(`p${index}`, "07:00", "07:30")
      )
    );
    expect(placed.map((entry) => entry.lane)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(placed.every((entry) => entry.laneCount === 6)).toBe(true);
  });

  test("un solape parcial también parte la franja", () => {
    expect(
      layout([item("a", "08:00", "09:00"), item("b", "08:30", "09:30")])
    ).toEqual(["a:0/2", "b:1/2"]);
  });

  /**
   * A se cruza con B y B con C, pero A y C no se tocan. Los tres comparten la
   * misma franja: darles anchos distintos dejaría huecos y solapes a la vez.
   */
  test("el denominador es el del grupo, no el del par", () => {
    const placed = assignLanes([
      item("a", "08:00", "09:00"),
      item("b", "08:30", "09:30"),
      item("c", "09:00", "10:00"),
    ]);
    expect(placed.every((entry) => entry.laneCount === 2)).toBe(true);
    expect(placed.map((entry) => `${entry.item.id}:${entry.lane}`)).toEqual([
      "a:0",
      "b:1",
      "c:0",
    ]);
  });

  test("un hueco entre grupos los separa: cada uno con su denominador", () => {
    const placed = assignLanes([
      item("a", "08:00", "08:30"),
      item("b", "08:00", "08:30"),
      item("c", "12:00", "12:30"),
    ]);
    const byId = new Map(
      placed.map((entry) => [entry.item.id, entry.laneCount])
    );
    expect(byId.get("a")).toBe(2);
    expect(byId.get("b")).toBe(2);
    expect(byId.get("c")).toBe(1);
  });

  test("el carril se reutiliza en cuanto queda libre", () => {
    // b libera el carril 1 a las 09:00, así que d puede volver a él.
    expect(
      layout([
        item("a", "08:00", "12:00"),
        item("b", "08:00", "09:00"),
        item("d", "09:00", "10:00"),
      ])
    ).toEqual(["a:0/2", "b:1/2", "d:1/2"]);
  });
});

describe("orden", () => {
  test("se ordena por hora de inicio aunque llegue al revés", () => {
    expect(
      layout([
        item("tarde", "16:00", "16:30"),
        item("mañana", "08:00", "08:30"),
      ])
    ).toEqual(["mañana:0/1", "tarde:0/1"]);
  });

  /** El bloque que abarca a los demás queda a la izquierda. */
  test("a igual hora, el más largo va primero", () => {
    const placed = assignLanes([
      item("corta", "08:00", "08:30"),
      item("larga", "08:00", "10:00"),
    ]);
    expect(placed.map((entry) => entry.item.id)).toEqual(["larga", "corta"]);
  });

  test("el reparto es estable ante el orden de entrada", () => {
    const first = layout([
      item("a", "08:00", "09:00"),
      item("b", "08:00", "09:00"),
    ]);
    const second = layout([
      item("b", "08:00", "09:00"),
      item("a", "08:00", "09:00"),
    ]);
    expect(first).toEqual(second);
  });
});

describe("minutesOfDay", () => {
  test("cuenta desde la medianoche local", () => {
    expect(minutesOfDay(new Date(2026, 8, 6, 7, 30))).toBe(450);
    expect(minutesOfDay(new Date(2026, 8, 6, 0, 0))).toBe(0);
    expect(minutesOfDay(new Date(2026, 8, 6, 20, 15))).toBe(1215);
  });
});
