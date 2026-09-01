import { describe, expect, test } from "bun:test";

import {
  buildOpportunityReport,
  type OpportunityRow,
  opportunityDays,
} from "./opportunity";

function row(
  requestedDay: string,
  scheduledDay: string,
  overrides: Partial<OpportunityRow> = {}
): OpportunityRow {
  return {
    requestedAt: new Date(`${requestedDay}T10:00:00-05:00`),
    scheduledAt: new Date(`${scheduledDay}T08:00:00-05:00`),
    specialtyName: "Medicina General",
    status: "completed",
    ...overrides,
  };
}

describe("opportunityDays", () => {
  test("cuenta días calendario entre petición y cita", () => {
    expect(opportunityDays(row("2026-09-01", "2026-09-08"))).toBe(7);
  });

  /**
   * Se compara por día, no por hora: una cita pedida a las 16:00 para el día
   * siguiente a las 08:00 es oportunidad de 1 día, no de 0.
   */
  test("ignora la hora dentro del día", () => {
    expect(opportunityDays(row("2026-09-01", "2026-09-02"))).toBe(1);
  });

  test("una cita el mismo día es oportunidad cero", () => {
    expect(opportunityDays(row("2026-09-01", "2026-09-01"))).toBe(0);
  });

  test("nunca es negativa", () => {
    expect(opportunityDays(row("2026-09-10", "2026-09-01"))).toBe(0);
  });
});

describe("buildOpportunityReport", () => {
  /**
   * La oportunidad mide la capacidad de respuesta de la institución. Una
   * inasistencia o una cancelación no son demora de la IPS, así que no cuentan.
   */
  test("excluye canceladas e inasistencias", () => {
    const report = buildOpportunityReport([
      row("2026-09-01", "2026-09-05"),
      row("2026-09-01", "2026-09-30", { status: "cancelled" }),
      row("2026-09-01", "2026-09-30", { status: "no-show" }),
    ]);

    expect(report.overall.total).toBe(1);
    expect(report.overall.averageDays).toBe(4);
  });

  test("cuenta los estados con fecha asignada", () => {
    const report = buildOpportunityReport([
      row("2026-09-01", "2026-09-03", { status: "scheduled" }),
      row("2026-09-01", "2026-09-03", { status: "confirmed" }),
      row("2026-09-01", "2026-09-03", { status: "checked-in" }),
      row("2026-09-01", "2026-09-03", { status: "in-progress" }),
      row("2026-09-01", "2026-09-03", { status: "completed" }),
    ]);

    expect(report.overall.total).toBe(5);
  });

  test("sin datos no inventa cifras", () => {
    const report = buildOpportunityReport([]);
    expect(report.overall.total).toBe(0);
    expect(report.overall.averageDays).toBe(0);
    expect(report.bySpecialty).toEqual([]);
  });

  test("calcula media, mediana, máximo y percentil 90", () => {
    const dias = [1, 2, 3, 4, 5, 6, 7, 8, 9, 30];
    const report = buildOpportunityReport(
      dias.map((d) =>
        row("2026-09-01", new Date(2026, 8, 1 + d).toISOString().slice(0, 10))
      )
    );

    expect(report.overall.total).toBe(10);
    expect(report.overall.maxDays).toBe(30);
    expect(report.overall.medianDays).toBe(5);
    // El p90 revela la cola que la media esconde.
    expect(report.overall.p90Days).toBe(9);
    expect(report.overall.averageDays).toBeGreaterThan(
      report.overall.medianDays
    );
  });

  test("agrupa por especialidad y ordena por la peor", () => {
    const report = buildOpportunityReport([
      row("2026-09-01", "2026-09-02", { specialtyName: "Medicina General" }),
      row("2026-09-01", "2026-10-01", { specialtyName: "Dermatología" }),
      row("2026-09-01", "2026-09-03", { specialtyName: "Medicina General" }),
    ]);

    expect(report.bySpecialty[0]?.specialtyName).toBe("Dermatología");
    expect(report.bySpecialty[0]?.total).toBe(1);
    expect(report.bySpecialty[1]?.specialtyName).toBe("Medicina General");
    expect(report.bySpecialty[1]?.total).toBe(2);
  });

  test("las citas sin especialidad se agrupan aparte", () => {
    const report = buildOpportunityReport([
      row("2026-09-01", "2026-09-02", { specialtyName: null }),
    ]);

    expect(report.bySpecialty[0]?.specialtyName).toBe("Sin especialidad");
  });
});
