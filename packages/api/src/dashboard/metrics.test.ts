import { describe, expect, test } from "bun:test";

import {
  buildClinicalTeam,
  buildHourly,
  buildMetrics,
  buildPatientFlow,
  buildSpecialtyOccupancy,
  buildUpcoming,
  type DashboardRow,
  dayBounds,
  healthFromFailures,
  pct,
  ripsSyncDetail,
  type SlotRow,
  WAIT_THRESHOLD_MINUTES,
  waitMinutes,
} from "./metrics";

const NOW = new Date("2026-08-31T11:00:00.000Z");

function row(overrides: Partial<DashboardRow> = {}): DashboardRow {
  return {
    checkedInAt: null,
    encounterId: null,
    firstName: "Ana",
    middleName: null,
    lastName1: "Pérez",
    lastName2: null,
    practitionerId: "prac-1",
    practitionerName: "Dra. Uno",
    scheduledAt: new Date("2026-08-31T09:00:00.000Z"),
    serviceUnitId: "unit-1",
    serviceUnitName: "Consulta Externa",
    specialtyCode: "MEDGEN",
    specialtyName: "Medicina General",
    status: "scheduled",
    ...overrides,
  };
}

function slot(overrides: Partial<SlotRow> = {}): SlotRow {
  return {
    practitionerId: "prac-1",
    practitionerName: "Dra. Uno",
    serviceUnitName: "Consulta Externa",
    specialtyCode: "MEDGEN",
    specialtyName: "Medicina General",
    startAt: new Date("2026-08-31T08:00:00.000Z"),
    status: "available",
    ...overrides,
  };
}

describe("utilidades", () => {
  test("pct evita dividir por cero", () => {
    expect(pct(0, 0)).toBe(0);
    expect(pct(1, 3)).toBe(33);
  });

  test("dayBounds cubre el día local completo", () => {
    const { start, end } = dayBounds(new Date("2026-08-31T15:30:00.000Z"));
    expect(start.getHours()).toBe(0);
    expect(end.getTime() - start.getTime()).toBe(86_400_000);
  });

  test("healthFromFailures no inventa estado sin registros", () => {
    expect(healthFromFailures(0, 0)).toBe("unknown");
    expect(healthFromFailures(5, 0)).toBe("operational");
    expect(healthFromFailures(5, 1)).toBe("degraded");
  });

  test("ripsSyncDetail describe el estado real de los catálogos", () => {
    expect(ripsSyncDetail(0, 0, 0)).toBe("Sin catálogos sincronizados");
    expect(ripsSyncDetail(10, 3, 7)).toBe("3 tabla(s) pendiente(s)");
    expect(ripsSyncDetail(10, 0, 10)).toBe("10 tablas al día");
  });

  test("waitMinutes cuenta desde el check-in real y nunca es negativo", () => {
    const esperando = row({
      status: "checked-in",
      checkedInAt: new Date(NOW.getTime() - 25 * 60_000),
    });
    expect(waitMinutes(esperando, NOW)).toBe(25);
    // Sin check-in no hay espera que contar.
    expect(waitMinutes(row(), NOW)).toBe(0);
    const futuro = row({
      status: "checked-in",
      checkedInAt: new Date(NOW.getTime() + 60_000),
    });
    expect(waitMinutes(futuro, NOW)).toBe(0);
  });
});

describe("buildMetrics", () => {
  const slots = { available: 19, booked: 5, blocked: 4 };

  test("cuenta cada estado por separado y calcula porcentajes", () => {
    const rows = [
      row({ status: "confirmed" }),
      row({ status: "completed" }),
      row({ status: "no-show" }),
      row({ status: "cancelled" }),
    ];
    const metrics = buildMetrics(rows, 2, slots, NOW);

    expect(metrics.appointments.total).toBe(4);
    expect(metrics.appointments.confirmed).toBe(1);
    expect(metrics.appointments.previousTotal).toBe(2);
    expect(metrics.completed).toEqual({ count: 1, pctOfAgenda: 25 });
    // Las canceladas no se mezclan con las inasistencias.
    expect(metrics.noShow).toEqual({ count: 1, pct: 25 });
  });

  test("la ocupación excluye los cupos bloqueados de la capacidad", () => {
    const metrics = buildMetrics([], 0, slots, NOW);
    // 5 reservados sobre 24 (5 + 19); los 4 bloqueados no cuentan.
    expect(metrics.occupancy).toEqual({
      pct: 21,
      freeSlots: 19,
      bookedSlots: 5,
      totalSlots: 24,
    });
  });

  test("marca a los pacientes que superan el umbral de espera", () => {
    const rows = [
      row({
        status: "checked-in",
        checkedInAt: new Date(
          NOW.getTime() - (WAIT_THRESHOLD_MINUTES + 5) * 60_000
        ),
      }),
      row({
        status: "checked-in",
        checkedInAt: new Date(NOW.getTime() - 60_000),
      }),
    ];
    const metrics = buildMetrics(rows, 0, slots, NOW);
    expect(metrics.waiting.count).toBe(2);
    expect(metrics.waiting.overThreshold).toBe(1);
  });

  test("«en curso» son atenciones abiertas, no las ya cerradas", () => {
    const rows = [
      row({ encounterId: "enc-1", status: "in-progress", serviceUnitId: "u1" }),
      row({ encounterId: "enc-2", status: "checked-in", serviceUnitId: "u2" }),
      row({ encounterId: "enc-3", status: "completed" }),
    ];
    const metrics = buildMetrics(rows, 0, slots, NOW);
    expect(metrics.inProgress).toEqual({ count: 2, activeUnits: 2 });
  });

  test("un encounter de una cita cancelada no cuenta como atención abierta", () => {
    const rows = [row({ encounterId: "enc-1", status: "cancelled" })];
    const metrics = buildMetrics(rows, 0, slots, NOW);
    expect(metrics.inProgress.count).toBe(0);
  });
});

describe("buildHourly", () => {
  test("agrupa por hora programada y clasifica por estado actual", () => {
    const rows = [
      row({ scheduledAt: new Date("2026-08-31T09:00:00.000Z") }),
      row({
        scheduledAt: new Date("2026-08-31T09:30:00.000Z"),
        status: "checked-in",
      }),
      row({
        scheduledAt: new Date("2026-08-31T10:00:00.000Z"),
        status: "completed",
      }),
      row({
        scheduledAt: new Date("2026-08-31T10:30:00.000Z"),
        encounterId: "enc-1",
        status: "in-progress",
      }),
    ];
    const hourly = buildHourly(rows);
    const [first, second] = hourly;

    expect(hourly).toHaveLength(2);
    expect(first?.scheduled).toBe(1);
    expect(first?.waiting).toBe(1);
    expect(second?.completed).toBe(1);
    expect(second?.inAttention).toBe(1);
    // El resultado siempre viene ordenado por hora.
    expect(first?.hour).toBeLessThan(second?.hour ?? 0);
  });
});

describe("buildPatientFlow", () => {
  test("«llegaron» acumula sala, atención y atendidas", () => {
    const rows = [
      row({ status: "scheduled" }),
      row({ status: "checked-in" }),
      row({ encounterId: "enc-1", status: "in-progress" }),
      row({ status: "completed" }),
    ];
    expect(buildPatientFlow(rows)).toEqual({
      scheduled: 4,
      arrived: 3,
      inRoom: 1,
      inAttention: 1,
      completed: 1,
    });
  });
});

describe("buildSpecialtyOccupancy", () => {
  test("ordena por ocupación y marca la saturación", () => {
    const slots = [
      ...Array.from({ length: 9 }, () => slot({ status: "booked" })),
      slot({ status: "available" }),
      slot({
        specialtyCode: "PED",
        specialtyName: "Pediatría",
        status: "booked",
      }),
      ...Array.from({ length: 3 }, () =>
        slot({
          specialtyCode: "PED",
          specialtyName: "Pediatría",
          status: "available",
        })
      ),
    ];
    const result = buildSpecialtyOccupancy(slots);

    expect(result[0]?.specialtyName).toBe("Medicina General");
    expect(result[0]?.pct).toBe(90);
    expect(result[0]?.saturated).toBe(true);
    expect(result[1]?.pct).toBe(25);
    expect(result[1]?.saturated).toBe(false);
  });

  test("agrupa por nombre cuando el motor no entrega código de especialidad", () => {
    const result = buildSpecialtyOccupancy([
      slot({ specialtyCode: null, status: "booked" }),
      slot({ specialtyCode: null, status: "available" }),
      slot({ specialtyCode: null, status: "booked" }),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]?.specialtyName).toBe("Medicina General");
    expect(result[0]?.booked).toBe(2);
    expect(result[0]?.freeSlots).toBe(1);
  });

  test("descarta especialidades sin capacidad y no cuenta bloqueados", () => {
    expect(buildSpecialtyOccupancy([slot({ status: "blocked" })])).toEqual([]);
  });
});

describe("buildClinicalTeam", () => {
  test("una atención abierta manda sobre el resto de estados", () => {
    const rows = [
      row({ status: "completed" }),
      row({ encounterId: "enc-1", status: "in-progress" }),
    ];
    const team = buildClinicalTeam(rows, [slot()], NOW);

    expect(team.members).toHaveLength(1);
    expect(team.members[0]?.status).toBe("in_attention");
    expect(team.active).toBe(1);
  });

  test("marca retraso cuando hay espera sobre el umbral sin atender", () => {
    const rows = [
      row({
        status: "checked-in",
        checkedInAt: new Date(
          NOW.getTime() - (WAIT_THRESHOLD_MINUTES + 10) * 60_000
        ),
      }),
    ];
    const team = buildClinicalTeam(rows, [slot()], NOW);

    expect(team.members[0]?.status).toBe("delayed");
    expect(team.members[0]?.delayMinutes).toBe(WAIT_THRESHOLD_MINUTES + 10);
    expect(team.paused).toBe(1);
  });

  test("quien tiene parrilla pero ninguna cita queda «sin iniciar»", () => {
    const team = buildClinicalTeam([], [slot()], NOW);
    expect(team.scheduled).toBe(1);
    expect(team.notStarted).toBe(1);
    expect(team.active).toBe(0);
  });
});

describe("buildUpcoming", () => {
  test("solo devuelve citas futuras aún abiertas, en orden", () => {
    const rows = [
      {
        ...row({ scheduledAt: new Date("2026-08-31T14:00:00.000Z") }),
        appointmentId: "a2",
      },
      {
        ...row({ scheduledAt: new Date("2026-08-31T12:00:00.000Z") }),
        appointmentId: "a1",
      },
      // Pasada: se descarta.
      {
        ...row({ scheduledAt: new Date("2026-08-31T08:00:00.000Z") }),
        appointmentId: "a0",
      },
      // Futura pero cancelada: se descarta.
      {
        ...row({
          scheduledAt: new Date("2026-08-31T15:00:00.000Z"),
          status: "cancelled",
        }),
        appointmentId: "a3",
      },
    ];
    const upcoming = buildUpcoming(rows, NOW);

    expect(upcoming.map((item) => item.appointmentId)).toEqual(["a1", "a2"]);
    expect(upcoming[0]?.patientName).toBe("Ana Pérez");
  });
});
