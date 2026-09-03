import { describe, expect, test } from "bun:test";

import {
  isTriagePriority,
  occupancy,
  queueEntryStatus,
  sortEmergencyQueue,
  TRIAGE_LEVELS,
  triageLabel,
  triageLevel,
} from "./triage";

const MIN = 60_000;

describe("niveles de triaje", () => {
  test("son las cuatro prioridades peruanas, en orden", () => {
    expect(Object.keys(TRIAGE_LEVELS)).toEqual(["I", "II", "III", "IV"]);
    expect(triageLabel("I")).toBe("Emergencia");
    expect(triageLabel("II")).toBe("Urgencia mayor");
    expect(triageLabel("III")).toBe("Urgencia menor");
    expect(triageLabel("IV")).toBe("No urgente");
  });

  test("la prioridad I no declara tiempo objetivo", () => {
    // Poner un número ahí sugeriría que esa espera es aceptable.
    expect(TRIAGE_LEVELS.I.targetMinutes).toBeNull();
    expect(TRIAGE_LEVELS.II.targetMinutes).toBe(15);
  });

  test("rechaza prioridades ajenas", () => {
    expect(isTriagePriority("II")).toBe(true);
    expect(isTriagePriority("V")).toBe(false);
    expect(isTriagePriority("ROJO")).toBe(false);
    expect(triageLevel("ROJO")).toBeUndefined();
  });
});

describe("espera y objetivo de atención", () => {
  const ahora = new Date("2026-09-01T12:00:00");

  test("un II con veinte minutos de espera está excedido", () => {
    const estado = queueEntryStatus(
      {
        assessedAt: new Date(ahora.getTime() - 20 * MIN),
        priority: "II",
        startedCareAt: null,
      },
      ahora
    );
    expect(estado.waitedMinutes).toBe(20);
    expect(estado.breached).toBe(true);
    expect(estado.overdueMinutes).toBe(5);
  });

  test("un IV con dos horas de espera sigue dentro de objetivo", () => {
    const estado = queueEntryStatus(
      {
        assessedAt: new Date(ahora.getTime() - 120 * MIN),
        priority: "IV",
        startedCareAt: null,
      },
      ahora
    );
    // Esperar más no significa estar peor: por eso la pantalla no ordena solo
    // por tiempo.
    expect(estado.waitedMinutes).toBe(120);
    expect(estado.breached).toBe(false);
  });

  test("la prioridad I está excedida desde el primer minuto", () => {
    const estado = queueEntryStatus(
      {
        assessedAt: new Date(ahora.getTime() - 2 * MIN),
        priority: "I",
        startedCareAt: null,
      },
      ahora
    );
    expect(estado.breached).toBe(true);
  });

  test("la espera se detiene cuando empieza la atención", () => {
    const estado = queueEntryStatus(
      {
        assessedAt: new Date(ahora.getTime() - 90 * MIN),
        priority: "II",
        startedCareAt: new Date(ahora.getTime() - 80 * MIN),
      },
      ahora
    );
    expect(estado.waitedMinutes).toBe(10);
    // Ya fue atendido: no sigue contando como incumplido.
    expect(estado.breached).toBe(false);
  });
});

describe("orden de la cola de emergencia", () => {
  const t = (m: number) => new Date(Date.now() - m * MIN);

  test("la prioridad manda sobre la hora de llegada", () => {
    const orden = sortEmergencyQueue([
      {
        assessedAt: t(5),
        id: "resfriado",
        priority: "IV",
        startedCareAt: null,
      },
      { assessedAt: t(1), id: "infarto", priority: "I", startedCareAt: null },
      {
        assessedAt: t(30),
        id: "fractura",
        priority: "III",
        startedCareAt: null,
      },
    ]);
    // Ordenar solo por llegada haría esperar al infarto detrás del resfriado.
    expect(orden.map((e) => e.id)).toEqual([
      "infarto",
      "fractura",
      "resfriado",
    ]);
  });

  test("dentro de la misma prioridad manda quien llegó antes", () => {
    const orden = sortEmergencyQueue([
      { assessedAt: t(10), id: "segundo", priority: "II", startedCareAt: null },
      { assessedAt: t(40), id: "primero", priority: "II", startedCareAt: null },
    ]);
    expect(orden.map((e) => e.id)).toEqual(["primero", "segundo"]);
  });

  test("una prioridad desconocida va al final, no al principio", () => {
    const orden = sortEmergencyQueue([
      { assessedAt: t(1), id: "raro", priority: "X", startedCareAt: null },
      { assessedAt: t(50), id: "valido", priority: "III", startedCareAt: null },
    ]);
    // Un dato corrupto no debe colarse delante de un paciente clasificado.
    expect(orden.map((e) => e.id)).toEqual(["valido", "raro"]);
  });

  test("no muta el arreglo original", () => {
    const original = [
      { assessedAt: t(1), id: "b", priority: "IV", startedCareAt: null },
      { assessedAt: t(2), id: "a", priority: "I", startedCareAt: null },
    ];
    sortEmergencyQueue(original);
    expect(original[0]?.id).toBe("b");
  });
});

describe("ocupación de camas", () => {
  test("calcula porcentaje, ocupadas y libres", () => {
    const o = occupancy({ capacity: 8, occupied: 6 });
    expect(o.ratio).toBe(75);
    expect(o.available).toBe(2);
  });

  test("un servicio sin camas declaradas no está lleno", () => {
    // Dividir entre cero daría NaN y la UI mostraría «NaN %».
    const o = occupancy({ capacity: 0, occupied: 0 });
    expect(o.ratio).toBe(0);
    expect(o.available).toBe(0);
  });

  test("nunca reporta más ocupadas que camas", () => {
    const o = occupancy({ capacity: 4, occupied: 9 });
    expect(o.occupied).toBe(4);
    expect(o.ratio).toBe(100);
    expect(o.available).toBe(0);
  });
});
