import { describe, expect, test } from "bun:test";

import {
  dateToWallClock,
  generateDaySlots,
  MINUTES_PER_DAY,
  type NamedInterval,
  overlaps,
  type ScheduleWindow,
  toDayIntervals,
  validateBookingWindow,
  violatesBuffer,
} from "./schedule-engine";

const WEEKDAY_MONDAY = 1;

const morningWindow: ScheduleWindow = {
  weekday: WEEKDAY_MONDAY,
  startMinute: 480, // 08:00
  endMinute: 720, // 12:00
  slotMinutes: 30,
  serviceUnitId: null,
};

function busy(
  startMinute: number,
  endMinute: number,
  label?: string
): NamedInterval {
  return { startMinute, endMinute, label };
}

describe("violatesBuffer", () => {
  const occupied = [
    { startMinute: 540, endMinute: 570, label: "Cita 09:00" },
    { startMinute: 660, endMinute: 690, label: "Cita 11:00" },
  ];

  test("returns undefined with zero buffer (back-to-back allowed)", () => {
    expect(
      violatesBuffer({ startMinute: 570, endMinute: 600 }, occupied, 0)
    ).toBeUndefined();
  });

  test("rejects a slot that invades the buffer of the previous visit", () => {
    const violation = violatesBuffer(
      { startMinute: 570, endMinute: 600 },
      occupied,
      10
    );
    expect(violation?.label).toBe("Cita 09:00");
  });

  test("rejects a slot that leaves too little buffer for the next visit", () => {
    const violation = violatesBuffer(
      { startMinute: 630, endMinute: 660 },
      occupied,
      10
    );
    expect(violation?.label).toBe("Cita 11:00");
  });

  test("accepts a slot with enough separation on both sides", () => {
    expect(
      violatesBuffer({ startMinute: 580, endMinute: 610 }, occupied, 10)
    ).toBeUndefined();
  });
});

describe("overlaps", () => {
  test("half-open intervals touching at a boundary do not overlap", () => {
    expect(
      overlaps(
        { startMinute: 480, endMinute: 510 },
        { startMinute: 510, endMinute: 540 }
      )
    ).toBe(false);
  });
  test("overlapping intervals detected", () => {
    expect(
      overlaps(
        { startMinute: 480, endMinute: 510 },
        { startMinute: 505, endMinute: 535 }
      )
    ).toBe(true);
  });
  test("contained interval overlaps", () => {
    expect(
      overlaps(
        { startMinute: 480, endMinute: 560 },
        { startMinute: 500, endMinute: 520 }
      )
    ).toBe(true);
  });
});

describe("dateToWallClock", () => {
  test("converts a local datetime", () => {
    const date = new Date(2026, 0, 5, 9, 15, 0); // 2026-01-05 is a Monday
    expect(dateToWallClock(date)).toEqual({ weekday: 1, minute: 555 });
  });
});

describe("toDayIntervals", () => {
  test("clamps intervals crossing midnight", () => {
    const day = new Date(2026, 0, 5, 10, 0, 0);
    const intervals = toDayIntervals(day, [
      {
        startsAt: new Date(2026, 0, 4, 22, 0, 0),
        endsAt: new Date(2026, 0, 5, 6, 0, 0),
      },
    ]);
    expect(intervals).toEqual([{ startMinute: 0, endMinute: 360 }]);
  });
  test("drops intervals outside the day", () => {
    const day = new Date(2026, 0, 5, 10, 0, 0);
    const intervals = toDayIntervals(day, [
      {
        startsAt: new Date(2026, 0, 6, 8, 0, 0),
        endsAt: new Date(2026, 0, 6, 9, 0, 0),
      },
    ]);
    expect(intervals).toEqual([]);
  });
});

describe("validateBookingWindow", () => {
  const base = {
    weekday: WEEKDAY_MONDAY,
    startMinute: 480, // 08:00
    durationMinutes: 30,
    windows: [morningWindow],
    blocks: [] as NamedInterval[],
    appointments: [] as NamedInterval[],
  };

  test("accepts a slot inside the window", () => {
    expect(validateBookingWindow(base)).toEqual([]);
  });

  test("rejects when the practitioner has no schedule that weekday", () => {
    const issues = validateBookingWindow({ ...base, weekday: 0 });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe("no_schedule");
  });

  test("rejects a slot that does not fully fit (ends after window)", () => {
    const issues = validateBookingWindow({ ...base, startMinute: 1170 }); // 19:30
    expect(issues.map((i) => i.code)).toContain("outside_schedule");
  });

  test("rejects a slot that does not fully fit (duration spills over)", () => {
    const issues = validateBookingWindow({ ...base, startMinute: 690 }); // 11:30 + 30 = 12:00 boundary → fits
    expect(issues).toEqual([]);
    const spill = validateBookingWindow({
      ...base,
      startMinute: 695,
      durationMinutes: 30,
    });
    expect(spill.map((i) => i.code)).toContain("outside_schedule");
  });

  test("accepts a slot ending exactly at the window boundary", () => {
    const issues = validateBookingWindow({
      ...base,
      startMinute: 690,
    });
    expect(issues).toEqual([]);
  });

  test("reports a block with its label", () => {
    const issues = validateBookingWindow({
      ...base,
      blocks: [busy(490, 520, "Vacaciones")],
    });
    expect(issues.map((i) => i.code)).toContain("blocked");
    expect(issues[0]?.message).toContain("Vacaciones");
  });

  test("reports an overlapping appointment with its label", () => {
    const issues = validateBookingWindow({
      ...base,
      appointments: [busy(495, 525, "Paciente Pérez")],
    });
    expect(issues.map((i) => i.code)).toContain("overlap");
    expect(issues[0]?.message).toContain("Paciente Pérez");
  });

  test("allows back-to-back appointments (half-open)", () => {
    const issues = validateBookingWindow({
      ...base,
      startMinute: 510, // 08:30 right after an appointment ending 08:30
      appointments: [busy(480, 510, "Paciente Pérez")],
    });
    expect(issues).toEqual([]);
  });
});

describe("generateDaySlots", () => {
  test("generates slots at window granularity", () => {
    const slots = generateDaySlots({
      windows: [morningWindow],
      blocks: [],
      appointments: [],
      durationMinutes: 30,
    });
    expect(slots).toHaveLength(8); // 08:00 … 11:30
    expect(slots[0]).toMatchObject({
      startMinute: 480,
      endMinute: 510,
      available: true,
    });
    expect(slots.at(-1)?.startMinute).toBe(690);
  });

  test("marks slots overlapping an appointment as unavailable", () => {
    const slots = generateDaySlots({
      windows: [morningWindow],
      blocks: [],
      appointments: [busy(540, 570, "Paciente Pérez")], // 09:00–09:30
      durationMinutes: 30,
    });
    const unavailable = slots.filter((s) => !s.available);
    // 540–570 (09:00–09:30) solo bloquea el slot que inicia a las 09:00:
    // 09:30 es half-open, no solapa.
    expect(unavailable.map((s) => s.startMinute)).toEqual([540]);
  });

  test("marks slots overlapping a block as unavailable", () => {
    const slots = generateDaySlots({
      windows: [morningWindow],
      blocks: [busy(480, 600, "Reunión")],
      appointments: [],
      durationMinutes: 30,
    });
    expect(slots.filter((s) => !s.available)).toHaveLength(4); // 08:00…09:30
    expect(slots.filter((s) => s.available)).toHaveLength(4);
  });

  test("skips starts that would spill past the window end", () => {
    const slots = generateDaySlots({
      windows: [{ ...morningWindow, endMinute: 725 }], // window ends 12:05
      blocks: [],
      appointments: [],
      durationMinutes: 30,
    });
    expect(slots.at(-1)?.endMinute).toBeLessThanOrEqual(725);
  });

  test("handles split shifts (two windows)", () => {
    const slots = generateDaySlots({
      windows: [
        morningWindow,
        {
          weekday: WEEKDAY_MONDAY,
          startMinute: 840, // 14:00
          endMinute: 1020, // 17:00
          slotMinutes: 30,
          serviceUnitId: null,
        },
      ],
      blocks: [],
      appointments: [],
      durationMinutes: 30,
    });
    expect(slots).toHaveLength(14); // 8 morning + 6 afternoon
  });

  test("respects MINUTES_PER_DAY boundary constant", () => {
    expect(MINUTES_PER_DAY).toBe(1440);
  });
});
