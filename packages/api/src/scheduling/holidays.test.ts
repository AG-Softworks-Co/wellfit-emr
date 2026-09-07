import { describe, expect, test } from "bun:test";

import {
  easterSunday,
  endOfLocalDay,
  type Holiday,
  holidaysForYear,
  nextMonday,
  startOfLocalDay,
} from "./holidays";

function dateOf(holidays: Holiday[], name: string): string | undefined {
  return holidays.find((holiday) => holiday.name === name)?.date;
}

describe("easterSunday", () => {
  /** Fechas publicadas: si el algoritmo se desvia, todo lo pascual se desvia. */
  test.each([
    [2024, "2024-03-31"],
    [2025, "2025-04-20"],
    [2026, "2026-04-05"],
    [2027, "2027-03-28"],
    [2030, "2030-04-21"],
  ])("Pascua de %i", (year, expected) => {
    const easter = easterSunday(year);
    const month = `${easter.getMonth() + 1}`.padStart(2, "0");
    const day = `${easter.getDate()}`.padStart(2, "0");
    expect(`${easter.getFullYear()}-${month}-${day}`).toBe(expected);
  });

  test("la Pascua siempre cae en domingo", () => {
    for (let year = 2024; year <= 2040; year++) {
      expect(easterSunday(year).getDay()).toBe(0);
    }
  });
});

describe("nextMonday", () => {
  test("un lunes se queda donde esta", () => {
    // 2026-01-05 es lunes.
    expect(nextMonday(new Date(2026, 0, 5)).getDate()).toBe(5);
  });

  test("un martes se corre seis dias", () => {
    expect(nextMonday(new Date(2026, 0, 6)).getDate()).toBe(12);
  });

  test("un domingo se corre al dia siguiente", () => {
    // 2026-01-11 es domingo.
    expect(nextMonday(new Date(2026, 0, 11)).getDate()).toBe(12);
  });
});

describe("holidaysForYear · Peru", () => {
  const holidays = holidaysForYear("PE", 2026);

  test("son 16 desde la Ley 31794", () => {
    expect(holidays).toHaveLength(16);
  });

  test("antes de 2024 eran 12", () => {
    expect(holidaysForYear("PE", 2023)).toHaveLength(12);
  });

  test("los cuatro nuevos no existen en 2023", () => {
    const previos = holidaysForYear("PE", 2023);
    expect(dateOf(previos, "Batalla de Junín")).toBeUndefined();
    expect(dateOf(holidays, "Batalla de Junín")).toBe("2026-08-06");
  });

  test("las fiestas patrias son dos dias seguidos", () => {
    const patrias = holidays.filter((h) => h.name === "Fiestas Patrias");
    expect(patrias.map((h) => h.date)).toEqual(["2026-07-28", "2026-07-29"]);
  });

  test("los pascuales siguen a la Pascua de ese ano", () => {
    // Pascua 2026: 5 de abril.
    expect(dateOf(holidays, "Jueves Santo")).toBe("2026-04-02");
    expect(dateOf(holidays, "Viernes Santo")).toBe("2026-04-03");
  });

  /** Peru no aplica la ley Emiliani: sus feriados fijos no se mueven. */
  test("un feriado fijo no se corre aunque caiga en domingo", () => {
    // 2026-11-01 es domingo.
    expect(dateOf(holidays, "Todos los Santos")).toBe("2026-11-01");
  });
});

describe("holidaysForYear · Colombia", () => {
  const holidays = holidaysForYear("CO", 2026);

  test("son 18", () => {
    expect(holidays).toHaveLength(18);
  });

  /**
   * Cuando la Pascua cae tarde, el Sagrado Corazon coincide con el San Pedro
   * corrido al lunes y el pais tiene 17 dias festivos. Los dos nombres se
   * conservan; el dia bloqueado es uno solo.
   */
  test("2025 tiene 17 porque dos feriados caen el mismo lunes", () => {
    const dosMilVeinticinco = holidaysForYear("CO", 2025);
    expect(dosMilVeinticinco).toHaveLength(17);
    expect(dosMilVeinticinco.find((h) => h.date === "2025-06-30")?.name).toBe(
      "Sagrado Corazón y San Pedro y San Pablo"
    );
  });

  test("los que corre la ley Emiliani caen en lunes", () => {
    const movidos = [
      "Reyes Magos",
      "Día de San José",
      "San Pedro y San Pablo",
      "Asunción de la Virgen",
      "Día de la Raza",
      "Todos los Santos",
      "Independencia de Cartagena",
    ];
    for (const name of movidos) {
      const date = dateOf(holidays, name);
      expect(date).toBeDefined();
      expect(startOfLocalDay(date ?? "").getDay()).toBe(1);
    }
  });

  test("Reyes de 2026 se corre del martes 6 al lunes 12", () => {
    expect(dateOf(holidays, "Reyes Magos")).toBe("2026-01-12");
  });

  test("los tres pascuales corridos tambien caen en lunes", () => {
    for (const name of [
      "Ascensión del Señor",
      "Corpus Christi",
      "Sagrado Corazón",
    ]) {
      expect(startOfLocalDay(dateOf(holidays, name) ?? "").getDay()).toBe(1);
    }
  });

  test("los fijos se quedan donde estan", () => {
    expect(dateOf(holidays, "Día de la Independencia")).toBe("2026-07-20");
    expect(dateOf(holidays, "Batalla de Boyacá")).toBe("2026-08-07");
    expect(dateOf(holidays, "Navidad")).toBe("2026-12-25");
  });

  test("Jueves y Viernes Santo NO se corren al lunes", () => {
    expect(dateOf(holidays, "Jueves Santo")).toBe("2026-04-02");
    expect(dateOf(holidays, "Viernes Santo")).toBe("2026-04-03");
  });
});

describe("invariantes de cualquier ano", () => {
  test("nunca se repite un dia", () => {
    for (const country of ["PE", "CO"] as const) {
      for (let year = 2024; year <= 2040; year++) {
        const dates = holidaysForYear(country, year).map((h) => h.date);
        expect(new Set(dates).size).toBe(dates.length);
      }
    }
  });

  test("todos caen dentro del ano pedido", () => {
    for (const country of ["PE", "CO"] as const) {
      for (let year = 2024; year <= 2040; year++) {
        for (const holiday of holidaysForYear(country, year)) {
          expect(holiday.date.startsWith(`${year}-`)).toBe(true);
        }
      }
    }
  });

  test("vienen ordenados por fecha", () => {
    const dates = holidaysForYear("CO", 2027).map((h) => h.date);
    expect([...dates].sort()).toEqual(dates);
  });
});

describe("limites del dia", () => {
  test("el feriado empieza a medianoche y acaba en la del dia siguiente", () => {
    const start = startOfLocalDay("2026-07-28");
    const end = endOfLocalDay("2026-07-28");
    expect(start.getHours()).toBe(0);
    expect(start.getDate()).toBe(28);
    expect(end.getDate()).toBe(29);
    expect(end.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000);
  });
});
