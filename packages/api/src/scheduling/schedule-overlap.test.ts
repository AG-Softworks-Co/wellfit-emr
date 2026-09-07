import { describe, expect, test } from "bun:test";

import {
  findOverlappingSchedule,
  type ScheduleSpan,
  schedulesOverlap,
} from "./schedule-overlap";

function span(overrides: Partial<ScheduleSpan> = {}): ScheduleSpan {
  return {
    endDate: "2026-12-31",
    endTime: "12:00",
    id: "a",
    startDate: "2026-09-01",
    startTime: "08:00",
    weekdays: "1,2,3,4,5",
    ...overrides,
  };
}

describe("schedulesOverlap", () => {
  test("dos parrillas identicas chocan", () => {
    expect(schedulesOverlap(span(), span({ id: "b" }))).toBe(true);
  });

  test("una parrilla no choca consigo misma", () => {
    expect(schedulesOverlap(span(), span())).toBe(false);
  });

  describe("por fechas", () => {
    test("rangos disjuntos no chocan", () => {
      expect(
        schedulesOverlap(
          span(),
          span({ endDate: "2027-06-30", id: "b", startDate: "2027-01-01" })
        )
      ).toBe(false);
    });

    test("rangos que se tocan un solo dia chocan", () => {
      expect(
        schedulesOverlap(
          span({ endDate: "2026-09-30" }),
          span({ endDate: "2026-12-31", id: "b", startDate: "2026-09-30" })
        )
      ).toBe(true);
    });
  });

  describe("por dia de la semana", () => {
    /** Martes y jueves no chocan aunque cubran el mismo mes y la misma hora. */
    test("dias distintos no chocan", () => {
      expect(
        schedulesOverlap(
          span({ weekdays: "2" }),
          span({ id: "b", weekdays: "4" })
        )
      ).toBe(false);
    });

    test("basta un dia en comun", () => {
      expect(
        schedulesOverlap(
          span({ weekdays: "1,3" }),
          span({ id: "b", weekdays: "3,5" })
        )
      ).toBe(true);
    });
  });

  describe("por franja horaria", () => {
    test("manana y tarde no chocan", () => {
      expect(
        schedulesOverlap(
          span({ endTime: "12:00", startTime: "08:00" }),
          span({ endTime: "18:00", id: "b", startTime: "14:00" })
        )
      ).toBe(false);
    });

    /** El fin es exclusivo: un turno que empieza cuando el otro acaba no choca. */
    test("turnos consecutivos no chocan", () => {
      expect(
        schedulesOverlap(
          span({ endTime: "12:00", startTime: "08:00" }),
          span({ endTime: "16:00", id: "b", startTime: "12:00" })
        )
      ).toBe(false);
    });

    test("solape parcial de una hora si choca", () => {
      expect(
        schedulesOverlap(
          span({ endTime: "12:00", startTime: "08:00" }),
          span({ endTime: "15:00", id: "b", startTime: "11:00" })
        )
      ).toBe(true);
    });

    test("una franja contenida en otra choca", () => {
      expect(
        schedulesOverlap(
          span({ endTime: "18:00", startTime: "07:00" }),
          span({ endTime: "11:00", id: "b", startTime: "10:00" })
        )
      ).toBe(true);
    });
  });

  test("hace falta que coincidan las tres dimensiones", () => {
    // Misma hora y mismo dia, pero otro trimestre.
    expect(
      schedulesOverlap(
        span(),
        span({ endDate: "2027-03-31", id: "b", startDate: "2027-01-01" })
      )
    ).toBe(false);
  });
});

describe("findOverlappingSchedule", () => {
  test("devuelve la primera que choca", () => {
    const found = findOverlappingSchedule(span({ id: "nueva" }), [
      span({ id: "otra-hora", endTime: "18:00", startTime: "14:00" }),
      span({ id: "choca" }),
    ]);
    expect(found?.id).toBe("choca");
  });

  test("sin choques devuelve null", () => {
    expect(
      findOverlappingSchedule(span({ id: "nueva" }), [
        span({ id: "tarde", endTime: "18:00", startTime: "14:00" }),
      ])
    ).toBeNull();
  });

  test("una lista vacia nunca choca", () => {
    expect(findOverlappingSchedule(span(), [])).toBeNull();
  });
});
