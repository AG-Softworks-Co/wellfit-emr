import { describe, expect, test } from "bun:test";

import {
  type BlockOccurrence,
  describeRecurringBlock,
  expandRecurringBlock,
  MAX_BLOCK_OCCURRENCES,
  type RecurringBlockInput,
} from "./exception-recurrence";

function input(
  overrides: Partial<RecurringBlockInput> = {}
): RecurringBlockInput {
  return {
    cadence: "weekly",
    endTime: "16:00",
    fromDate: "2026-09-01",
    startTime: "15:00",
    untilDate: "2026-09-30",
    weekdays: [5],
    ...overrides,
  };
}

function isoDay(moment: Date): string {
  const month = `${moment.getMonth() + 1}`.padStart(2, "0");
  const day = `${moment.getDate()}`.padStart(2, "0");
  return `${moment.getFullYear()}-${month}-${day}`;
}

function days(occurrences: BlockOccurrence[]): string[] {
  return occurrences.map((occurrence) => isoDay(occurrence.startAt));
}

describe("cadencia semanal", () => {
  test("todos los viernes de septiembre", () => {
    expect(days(expandRecurringBlock(input()))).toEqual([
      "2026-09-04",
      "2026-09-11",
      "2026-09-18",
      "2026-09-25",
    ]);
  });

  test("la hora es la misma en todas las ocurrencias", () => {
    for (const occurrence of expandRecurringBlock(input())) {
      expect(occurrence.startAt.getHours()).toBe(15);
      expect(occurrence.endAt.getHours()).toBe(16);
    }
  });

  test("varios dias a la vez", () => {
    expect(
      days(
        expandRecurringBlock(
          input({ untilDate: "2026-09-14", weekdays: [1, 3] })
        )
      )
    ).toEqual(["2026-09-02", "2026-09-07", "2026-09-09", "2026-09-14"]);
  });

  test("una semana si y otra no", () => {
    expect(days(expandRecurringBlock(input({ intervalWeeks: 2 })))).toEqual([
      "2026-09-04",
      "2026-09-18",
    ]);
  });

  /** El periodo es inclusivo por los dos extremos. */
  test("un unico dia que coincide genera una ocurrencia", () => {
    expect(
      days(
        expandRecurringBlock(
          input({ fromDate: "2026-09-04", untilDate: "2026-09-04" })
        )
      )
    ).toEqual(["2026-09-04"]);
  });

  test("las semanas se cuentan desde el inicio de la serie", () => {
    // Empezando el 7, «cada 2 semanas» debe caer el 11 y el 25, no el 4.
    expect(
      days(
        expandRecurringBlock(
          input({ fromDate: "2026-09-07", intervalWeeks: 2 })
        )
      )
    ).toEqual(["2026-09-11", "2026-09-25"]);
  });
});

describe("cadencia mensual", () => {
  const trimestre = { fromDate: "2026-09-01", untilDate: "2026-11-30" };

  test("el primer lunes de cada mes", () => {
    expect(
      days(
        expandRecurringBlock(
          input({
            ...trimestre,
            cadence: "monthly",
            weekdays: [1],
            weekOfMonth: 1,
          })
        )
      )
    ).toEqual(["2026-09-07", "2026-10-05", "2026-11-02"]);
  });

  test("el tercer martes de cada mes", () => {
    expect(
      days(
        expandRecurringBlock(
          input({
            ...trimestre,
            cadence: "monthly",
            weekdays: [2],
            weekOfMonth: 3,
          })
        )
      )
    ).toEqual(["2026-09-15", "2026-10-20", "2026-11-17"]);
  });

  test("el ultimo viernes de cada mes", () => {
    expect(
      days(
        expandRecurringBlock(
          input({
            ...trimestre,
            cadence: "monthly",
            weekdays: [5],
            weekOfMonth: -1,
          })
        )
      )
    ).toEqual(["2026-09-25", "2026-10-30", "2026-11-27"]);
  });

  /**
   * El ordinal cuenta apariciones del dia, no semanas del calendario: el primer
   * lunes de un mes que empieza en sabado sigue siendo el primer lunes.
   */
  test("el primer lunes de un mes que empieza en jueves", () => {
    expect(
      days(
        expandRecurringBlock(
          input({
            cadence: "monthly",
            fromDate: "2026-10-01",
            untilDate: "2026-10-31",
            weekdays: [1],
            weekOfMonth: 1,
          })
        )
      )
    ).toEqual(["2026-10-05"]);
  });

  test("un quinto viernes no existe y no se inventa", () => {
    expect(() =>
      expandRecurringBlock(
        input({
          cadence: "monthly",
          fromDate: "2026-09-01",
          untilDate: "2026-09-30",
          weekdays: [5],
          weekOfMonth: 4,
        })
      )
    ).not.toThrow();
    // Septiembre de 2026 tiene cuatro viernes: el cuarto es el 25.
    expect(
      days(
        expandRecurringBlock(
          input({
            cadence: "monthly",
            fromDate: "2026-09-01",
            untilDate: "2026-09-30",
            weekdays: [5],
            weekOfMonth: 4,
          })
        )
      )
    ).toEqual(["2026-09-25"]);
  });
});

describe("lo que se rechaza", () => {
  test("sin dias de la semana", () => {
    expect(() => expandRecurringBlock(input({ weekdays: [] }))).toThrow(
      "al menos un dia"
    );
  });

  test("hora final anterior a la inicial", () => {
    expect(() =>
      expandRecurringBlock(input({ endTime: "14:00", startTime: "16:00" }))
    ).toThrow("posterior a la inicial");
  });

  test("periodo invertido", () => {
    expect(() =>
      expandRecurringBlock(
        input({ fromDate: "2026-09-30", untilDate: "2026-09-01" })
      )
    ).toThrow("igual o posterior");
  });

  /** Un viernes pedido sobre un lunes suelto no cae en ningun dia. */
  test("una repeticion que no cae nunca", () => {
    expect(() =>
      expandRecurringBlock(
        input({ fromDate: "2026-09-07", untilDate: "2026-09-08" })
      )
    ).toThrow("no cae en ningun dia");
  });

  test("una serie desbordada", () => {
    expect(() =>
      expandRecurringBlock(
        input({
          untilDate: "2030-09-30",
          weekdays: [1, 2, 3, 4, 5],
        })
      )
    ).toThrow(`${MAX_BLOCK_OCCURRENCES}`);
  });

  test("un ano de lunes a viernes si cabe", () => {
    const occurrences = expandRecurringBlock(
      input({ untilDate: "2027-08-31", weekdays: [1, 2, 3, 4, 5] })
    );
    expect(occurrences.length).toBeGreaterThan(250);
    expect(occurrences.length).toBeLessThanOrEqual(MAX_BLOCK_OCCURRENCES);
  });

  test("hora mal escrita", () => {
    expect(() => expandRecurringBlock(input({ startTime: "25:00" }))).toThrow(
      "Hora invalida"
    );
  });

  test("intervalo fuera de rango", () => {
    expect(() => expandRecurringBlock(input({ intervalWeeks: 0 }))).toThrow(
      "entre 1 y 8"
    );
  });

  test("semana del mes fuera de rango", () => {
    expect(() =>
      expandRecurringBlock(input({ cadence: "monthly", weekOfMonth: 6 }))
    ).toThrow("1 a 4");
  });
});

describe("describeRecurringBlock", () => {
  test("semanal", () => {
    expect(describeRecurringBlock(input())).toBe(
      "Cada semana, viernes, de 15:00 a 16:00"
    );
  });

  test("cada dos semanas y varios dias", () => {
    expect(
      describeRecurringBlock(input({ intervalWeeks: 2, weekdays: [3, 1] }))
    ).toBe("Cada 2 semanas, lunes, miercoles, de 15:00 a 16:00");
  });

  test("mensual por ordinal", () => {
    expect(
      describeRecurringBlock(
        input({ cadence: "monthly", weekdays: [1], weekOfMonth: 1 })
      )
    ).toBe("Cada mes, el primer lunes, de 15:00 a 16:00");
  });

  test("el ultimo del mes", () => {
    expect(
      describeRecurringBlock(
        input({ cadence: "monthly", weekdays: [5], weekOfMonth: -1 })
      )
    ).toBe("Cada mes, el ultimo viernes, de 15:00 a 16:00");
  });
});
