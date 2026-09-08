import { describe, expect, test } from "bun:test";

import {
  ALERT_KIND_SPECS,
  countBySeverity,
  currentSeverity,
  dedupeKeyFor,
  isAlertKind,
  rankAlerts,
  type StaffAlert,
} from "./staff-alerts";

const NOW = new Date(2026, 8, 8, 12, 0, 0).getTime();

function alert(overrides: Partial<StaffAlert> = {}): StaffAlert {
  return {
    createdAt: new Date(NOW),
    id: "a1",
    kind: "handoff.pending",
    severity: "info",
    status: "open",
    ...overrides,
  };
}

function minutesAgo(minutes: number): Date {
  return new Date(NOW - minutes * 60_000);
}

describe("severidad que sube con el tiempo", () => {
  test("recién creado se queda en su severidad inicial", () => {
    expect(currentSeverity(alert(), NOW)).toBe("info");
  });

  test("antes del umbral no escala", () => {
    const spec = ALERT_KIND_SPECS["handoff.pending"];
    expect(
      currentSeverity(
        alert({ createdAt: minutesAgo(spec.escalateAfterMinutes - 1) }),
        NOW
      )
    ).toBe("info");
  });

  test("pasado el umbral sube un peldaño", () => {
    const spec = ALERT_KIND_SPECS["handoff.pending"];
    expect(
      currentSeverity(
        alert({ createdAt: minutesAgo(spec.escalateAfterMinutes) }),
        NOW
      )
    ).toBe("warning");
  });

  /** Si todo acabara en crítico, «crítico» dejaría de significar algo. */
  test("uno que ya era warning llega a crítico, y ahí se queda", () => {
    const old = alert({ createdAt: minutesAgo(600), severity: "warning" });
    expect(currentSeverity(old, NOW)).toBe("critical");
    expect(currentSeverity({ ...old, severity: "critical" }, NOW)).toBe(
      "critical"
    );
  });

  test("un tipo desconocido no escala: no se le inventa una regla", () => {
    expect(
      currentSeverity(
        alert({ createdAt: minutesAgo(600), kind: "lo.que.sea" }),
        NOW
      )
    ).toBe("info");
  });

  test("los tipos declarados se reconocen y los demás no", () => {
    expect(isAlertKind("handoff.pending")).toBe(true);
    expect(isAlertKind("handoff.inventado")).toBe(false);
  });
});

describe("orden", () => {
  /**
   * Ordenar solo por fecha entierra un aviso grave recién creado bajo veinte
   * informativos de la mañana.
   */
  test("primero lo grave, aunque sea más reciente", () => {
    const ranked = rankAlerts(
      [
        alert({ createdAt: minutesAgo(120), id: "viejo-leve" }),
        alert({
          createdAt: minutesAgo(1),
          id: "nuevo-grave",
          severity: "critical",
        }),
      ],
      NOW
    );
    expect(ranked.map((row) => row.id)).toEqual(["nuevo-grave", "viejo-leve"]);
  });

  test("a igual gravedad, el que lleva más esperando", () => {
    const ranked = rankAlerts(
      [
        alert({ createdAt: minutesAgo(5), id: "reciente", kind: "otro" }),
        alert({ createdAt: minutesAgo(50), id: "antiguo", kind: "otro" }),
      ],
      NOW
    );
    expect(ranked.map((row) => row.id)).toEqual(["antiguo", "reciente"]);
  });

  test("la severidad efectiva viaja con cada aviso", () => {
    const spec = ALERT_KIND_SPECS["handoff.pending"];
    const ranked = rankAlerts(
      [alert({ createdAt: minutesAgo(spec.escalateAfterMinutes + 5) })],
      NOW
    );
    expect(ranked[0]?.effectiveSeverity).toBe("warning");
    expect(ranked[0]?.minutesOpen).toBe(spec.escalateAfterMinutes + 5);
  });

  test("una lista vacía no rompe nada", () => {
    expect(rankAlerts([], NOW)).toEqual([]);
  });
});

describe("no duplicar el mismo hecho", () => {
  test("la clave identifica el hecho, no el aviso", () => {
    expect(dedupeKeyFor("handoff.pending", "h-1")).toBe("handoff.pending:h-1");
  });

  test("dos hechos distintos dan claves distintas", () => {
    expect(dedupeKeyFor("handoff.pending", "h-1")).not.toBe(
      dedupeKeyFor("handoff.pending", "h-2")
    );
  });
});

describe("recuento", () => {
  test("cuenta por la gravedad de ahora, no por la inicial", () => {
    const spec = ALERT_KIND_SPECS["handoff.pending"];
    const ranked = rankAlerts(
      [
        alert({ id: "1" }),
        alert({
          createdAt: minutesAgo(spec.escalateAfterMinutes + 1),
          id: "2",
        }),
        alert({ createdAt: minutesAgo(600), id: "3", severity: "warning" }),
      ],
      NOW
    );
    expect(countBySeverity(ranked)).toEqual({
      critical: 1,
      info: 1,
      warning: 1,
    });
  });

  test("sin avisos, todo a cero", () => {
    expect(countBySeverity([])).toEqual({ critical: 0, info: 0, warning: 0 });
  });
});
