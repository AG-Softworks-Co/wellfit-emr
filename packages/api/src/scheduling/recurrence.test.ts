import { describe, expect, test } from "bun:test";

import {
  addMonthsClamped,
  describeSeries,
  isSameLocalDay,
  MAX_OCCURRENCES,
  planSeries,
  recurrenceDates,
  type SeriesCandidateSlot,
} from "./recurrence";

/**
 * Fechas en la zona LOCAL del proceso, no con un desfase fijo. El módulo razona
 * en día local, así que fijar «-05:00» ataría los tests a Colombia y fallarían
 * en un runner en UTC — que es justo lo que pasó.
 */
const at = (iso: string) => {
  const [date, time] = iso.split("T");
  const [year, month, day] = (date ?? "").split("-").map(Number);
  const [hour, minute] = (time ?? "00:00:00").split(":").map(Number);
  return new Date(
    year ?? 2026,
    (month ?? 1) - 1,
    day ?? 1,
    hour ?? 0,
    minute ?? 0
  );
};
const key = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

describe("addMonthsClamped", () => {
  test("conserva el día cuando existe", () => {
    expect(key(addMonthsClamped(at("2026-03-15T09:00:00"), 1))).toBe(
      "2026-04-15"
    );
  });

  /**
   * `setMonth` desborda: el 31 de enero más un mes daría el 3 de marzo y el
   * paciente aparecería citado un día que no eligió nadie.
   */
  test("un 31 de enero cae en el último día de febrero", () => {
    expect(key(addMonthsClamped(at("2026-01-31T09:00:00"), 1))).toBe(
      "2026-02-28"
    );
  });

  test("respeta el año bisiesto", () => {
    expect(key(addMonthsClamped(at("2028-01-31T09:00:00"), 1))).toBe(
      "2028-02-29"
    );
  });

  test("cruza el cambio de año", () => {
    expect(key(addMonthsClamped(at("2026-11-20T09:00:00"), 3))).toBe(
      "2027-02-20"
    );
  });

  test("conserva la hora", () => {
    const result = addMonthsClamped(at("2026-03-15T14:30:00"), 2);
    expect(result.getHours()).toBe(14);
    expect(result.getMinutes()).toBe(30);
  });
});

describe("recurrenceDates", () => {
  test("la primera fecha es la de inicio", () => {
    const [first] = recurrenceDates(at("2026-03-03T09:00:00"), "weekly", 4);
    expect(key(first as Date)).toBe("2026-03-03");
  });

  test("semanal avanza de siete en siete", () => {
    const dates = recurrenceDates(at("2026-03-03T09:00:00"), "weekly", 4);
    expect(dates.map(key)).toEqual([
      "2026-03-03",
      "2026-03-10",
      "2026-03-17",
      "2026-03-24",
    ]);
  });

  test("quincenal avanza de catorce en catorce", () => {
    const dates = recurrenceDates(at("2026-03-03T09:00:00"), "biweekly", 3);
    expect(dates.map(key)).toEqual(["2026-03-03", "2026-03-17", "2026-03-31"]);
  });

  test("mensual mantiene el día del mes", () => {
    const dates = recurrenceDates(at("2026-03-10T09:00:00"), "monthly", 3);
    expect(dates.map(key)).toEqual(["2026-03-10", "2026-04-10", "2026-05-10"]);
  });

  test("trimestral salta tres meses", () => {
    const dates = recurrenceDates(at("2026-01-15T09:00:00"), "quarterly", 3);
    expect(dates.map(key)).toEqual(["2026-01-15", "2026-04-15", "2026-07-15"]);
  });

  /** Un control semanal de los martes sigue siendo martes. */
  test("todas las fechas conservan el día de la semana en cadencias por semana", () => {
    const dates = recurrenceDates(at("2026-03-03T09:00:00"), "weekly", 6);
    const weekdays = new Set(dates.map((d) => d.getDay()));
    expect(weekdays.size).toBe(1);
  });

  test("nunca pasa del tope de ocurrencias", () => {
    expect(
      recurrenceDates(at("2026-03-03T09:00:00"), "weekly", 99)
    ).toHaveLength(MAX_OCCURRENCES);
  });

  test("siempre genera al menos una", () => {
    expect(
      recurrenceDates(at("2026-03-03T09:00:00"), "weekly", 0)
    ).toHaveLength(1);
  });
});

describe("planSeries", () => {
  const slot = (iso: string, id = iso): SeriesCandidateSlot => ({
    id,
    startAt: at(iso),
  });

  test("empareja cada fecha con el cupo de su día", () => {
    const targets = recurrenceDates(at("2026-03-03T09:00:00"), "weekly", 2);
    const plan = planSeries(targets, [
      slot("2026-03-03T09:00:00"),
      slot("2026-03-10T09:00:00"),
    ]);

    expect(plan.matched).toBe(2);
    expect(plan.unmatched).toBe(0);
  });

  test("elige el cupo más cercano a la hora pedida", () => {
    const plan = planSeries(
      [at("2026-03-03T09:00:00")],
      [
        slot("2026-03-03T07:00:00", "temprano"),
        slot("2026-03-03T09:30:00", "cerca"),
        slot("2026-03-03T15:00:00", "tarde"),
      ]
    );

    expect(plan.occurrences[0]?.slot?.id).toBe("cerca");
  });

  /**
   * Mover la sesión al día siguiente sin avisar rompe la cadencia que pidió el
   * profesional: se prefiere señalar el hueco.
   */
  test("no busca en días vecinos", () => {
    const plan = planSeries(
      [at("2026-03-03T09:00:00")],
      [slot("2026-03-04T09:00:00")]
    );

    expect(plan.matched).toBe(0);
    expect(plan.occurrences[0]?.slot).toBeNull();
  });

  test("no asigna el mismo cupo dos veces", () => {
    const plan = planSeries(
      [at("2026-03-03T09:00:00"), at("2026-03-03T10:00:00")],
      [slot("2026-03-03T09:00:00", "unico")]
    );

    expect(plan.matched).toBe(1);
    expect(plan.unmatched).toBe(1);
  });

  test("informa las fechas sin cupo conservando su orden", () => {
    const targets = recurrenceDates(at("2026-03-03T09:00:00"), "weekly", 3);
    const plan = planSeries(targets, [slot("2026-03-10T09:00:00")]);

    expect(plan.occurrences.map((o) => o.slot !== null)).toEqual([
      false,
      true,
      false,
    ]);
  });

  test("sin cupos no empareja nada", () => {
    const plan = planSeries([at("2026-03-03T09:00:00")], []);
    expect(plan.matched).toBe(0);
  });
});

describe("describeSeries", () => {
  const targets = recurrenceDates(at("2026-03-03T09:00:00"), "weekly", 3);
  const slot = (iso: string) => ({ id: iso, startAt: at(iso) });

  test("serie completa", () => {
    const plan = planSeries(targets, [
      slot("2026-03-03T09:00:00"),
      slot("2026-03-10T09:00:00"),
      slot("2026-03-17T09:00:00"),
    ]);
    expect(describeSeries(plan)).toContain("todas con cupo");
  });

  test("serie parcial dice cuántas faltan", () => {
    const plan = planSeries(targets, [slot("2026-03-03T09:00:00")]);
    expect(describeSeries(plan)).toContain("1 de 3");
    expect(describeSeries(plan)).toContain("2");
  });

  test("serie sin ningún cupo", () => {
    expect(describeSeries(planSeries(targets, []))).toContain("Ninguna fecha");
  });
});

describe("isSameLocalDay", () => {
  test("distingue días aunque estén a pocas horas", () => {
    expect(
      isSameLocalDay(at("2026-03-03T23:00:00"), at("2026-03-04T01:00:00"))
    ).toBe(false);
  });

  test("reconoce el mismo día a horas distintas", () => {
    expect(
      isSameLocalDay(at("2026-03-03T07:00:00"), at("2026-03-03T19:00:00"))
    ).toBe(true);
  });
});
