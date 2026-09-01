/**
 * Oportunidad: cuántos días pasan entre que el paciente pide la cita y es
 * atendido.
 *
 * Es el indicador que el ministerio audita (Resolución 256 de 2016, dominio de
 * efectividad), y hasta ahora el sistema tenía el dato pero no lo calculaba: la
 * cita guarda `createdAt` —cuándo se pidió— y `scheduledAt` —para cuándo se
 * dio—, y nadie restaba lo uno de lo otro.
 *
 * Se mide sobre la fecha **asignada**, no sobre la atención efectiva: la
 * oportunidad describe la capacidad de respuesta de la institución, y una
 * inasistencia del paciente no debe contarse como demora de la IPS. Por eso las
 * citas canceladas y las inasistencias se excluyen.
 *
 * Módulo puro: quien consulta la base es el router.
 */

export interface OpportunityRow {
  /** Cuándo se pidió la cita. */
  requestedAt: Date;
  /** Para cuándo se asignó. */
  scheduledAt: Date;
  specialtyName: string | null;
  status: string;
}

/** Estados que cuentan: la institución respondió con una fecha. */
const COUNTED_STATUSES = new Set([
  "scheduled",
  "confirmed",
  "checked-in",
  "in-progress",
  "completed",
]);

export interface OpportunityMetric {
  averageDays: number;
  maxDays: number;
  medianDays: number;
  /** Percentil 90: la cola que la media esconde. */
  p90Days: number;
  total: number;
}

export interface OpportunityReport {
  bySpecialty: (OpportunityMetric & { specialtyName: string })[];
  overall: OpportunityMetric;
}

export function opportunityDays(row: OpportunityRow): number {
  return Math.max(
    0,
    Math.floor(
      (startOfDay(row.scheduledAt).getTime() -
        startOfDay(row.requestedAt).getTime()) /
        86_400_000
    )
  );
}

function startOfDay(value: Date): Date {
  const copy = new Date(value);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

const EMPTY: OpportunityMetric = {
  averageDays: 0,
  maxDays: 0,
  medianDays: 0,
  p90Days: 0,
  total: 0,
};

function metricFrom(days: readonly number[]): OpportunityMetric {
  if (days.length === 0) {
    return EMPTY;
  }

  const sorted = [...days].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);

  return {
    averageDays: Math.round((sum / sorted.length) * 10) / 10,
    maxDays: sorted.at(-1) ?? 0,
    medianDays: percentile(sorted, 0.5),
    p90Days: percentile(sorted, 0.9),
    total: sorted.length,
  };
}

/** Percentil por el método del más cercano, que no inventa valores. */
function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(fraction * sorted.length) - 1)
  );
  return sorted[index] ?? 0;
}

export function buildOpportunityReport(
  rows: readonly OpportunityRow[]
): OpportunityReport {
  const counted = rows.filter((row) => COUNTED_STATUSES.has(row.status));

  const bySpecialtyDays = new Map<string, number[]>();
  const allDays: number[] = [];

  for (const row of counted) {
    const days = opportunityDays(row);
    allDays.push(days);

    const key = row.specialtyName ?? "Sin especialidad";
    const bucket = bySpecialtyDays.get(key);
    if (bucket) {
      bucket.push(days);
    } else {
      bySpecialtyDays.set(key, [days]);
    }
  }

  return {
    bySpecialty: [...bySpecialtyDays.entries()]
      .map(([specialtyName, days]) => ({
        ...metricFrom(days),
        specialtyName,
      }))
      .sort((a, b) => b.averageDays - a.averageDays),
    overall: metricFrom(allDays),
  };
}
