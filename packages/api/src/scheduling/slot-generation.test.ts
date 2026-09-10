import { describe, expect, test } from "bun:test";
import { specialtyNameForCode } from "../master-data/specialties";
import {
  buildSlotPlan,
  parseWeekdays,
  rangesOverlap,
  SlotPlanError,
  serializeWeekdays,
  slotsPerDay,
  timeBlocksEnvelope,
} from "./slot-generation";

const baseInput = {
  startDate: "2026-09-01",
  endDate: "2026-09-01",
  timeBlocks: [{ startTime: "08:00", endTime: "12:00" }],
  slotDurationMinutes: 30,
  bufferMinutes: 0,
  weekdays: "1,2,3,4,5",
};

describe("parseWeekdays", () => {
  test("normalizes, deduplicates and sorts", () => {
    expect(parseWeekdays("5, 1,1, 3")).toEqual([1, 3, 5]);
  });

  test("rejects empty and out-of-range values", () => {
    expect(() => parseWeekdays("")).toThrow(SlotPlanError);
    expect(() => parseWeekdays("7")).toThrow(SlotPlanError);
  });

  test("serializeWeekdays is the inverse for valid input", () => {
    expect(serializeWeekdays([5, 1, 3, 1])).toBe("1,3,5");
  });
});

describe("buildSlotPlan", () => {
  test("generates back-to-back slots inside the daily window", () => {
    const plan = buildSlotPlan(baseInput);

    expect(plan).toHaveLength(8);
    expect(plan[0]?.startAt.getHours()).toBe(8);
    expect(plan[0]?.endAt.getMinutes()).toBe(30);
    expect(plan.at(-1)?.endAt.getHours()).toBe(12);
  });

  test("adds the disinfection buffer between consultations", () => {
    const plan = buildSlotPlan({ ...baseInput, bufferMinutes: 15 });

    // Paso de 45 min desde las 08:00 → 08:00, 08:45, 09:30, 10:15, 11:00.
    expect(plan).toHaveLength(5);
    expect(plan[1]?.startAt.getMinutes()).toBe(45);
  });

  test("never emits a slot that overflows the closing time", () => {
    const plan = buildSlotPlan({ ...baseInput, slotDurationMinutes: 45 });

    expect(plan).toHaveLength(5);
    expect(plan.at(-1)?.endAt.getHours()).toBe(11);
    expect(plan.at(-1)?.endAt.getMinutes()).toBe(45);
  });

  test("skips days that are not active", () => {
    // 2026-09-05 is a Saturday, 2026-09-06 a Sunday.
    const plan = buildSlotPlan({
      ...baseInput,
      startDate: "2026-09-05",
      endDate: "2026-09-06",
    });

    expect(plan).toHaveLength(0);
  });

  test("covers every active day of the range", () => {
    const plan = buildSlotPlan({
      ...baseInput,
      startDate: "2026-09-01",
      endDate: "2026-09-07",
    });

    // Mar 1 → Lun 7 sin fin de semana: 5 días hábiles × 8 slots.
    expect(plan).toHaveLength(40);
  });

  test("rejects inverted ranges and impossible windows", () => {
    expect(() =>
      buildSlotPlan({ ...baseInput, endDate: "2026-08-01" })
    ).toThrow(SlotPlanError);
    expect(() =>
      buildSlotPlan({
        ...baseInput,
        timeBlocks: [{ startTime: "08:00", endTime: "07:00" }],
      })
    ).toThrow(SlotPlanError);
    expect(() =>
      buildSlotPlan({
        ...baseInput,
        timeBlocks: [{ startTime: "8am", endTime: "12:00" }],
      })
    ).toThrow(SlotPlanError);
    expect(() => buildSlotPlan({ ...baseInput, timeBlocks: [] })).toThrow(
      SlotPlanError
    );
  });

  test("guards against unbounded generation", () => {
    expect(() =>
      buildSlotPlan({
        ...baseInput,
        endDate: "2027-08-30",
        timeBlocks: [{ startTime: "00:00", endTime: "23:55" }],
        slotDurationMinutes: 5,
        weekdays: "0,1,2,3,4,5,6",
      })
    ).toThrow(SlotPlanError);
  });
});

describe("buildSlotPlan con varios turnos", () => {
  const morningAndAfternoon = {
    ...baseInput,
    timeBlocks: [
      { label: "Turno Mañana", startTime: "08:00", endTime: "13:00" },
      { label: "Turno Tarde", startTime: "14:00", endTime: "18:00" },
    ],
    slotDurationMinutes: 15,
    bufferMinutes: 5,
  };

  test("genera cupos en cada bloque y respeta la pausa intermedia", () => {
    const plan = buildSlotPlan(morningAndAfternoon);

    // Paso de 20 min: 15 cupos en la mañana (08:00–13:00) y 12 en la tarde.
    expect(plan).toHaveLength(27);
    expect(plan[0]?.startAt.getHours()).toBe(8);
    // Ningún cupo cae dentro de la pausa 13:00–14:00.
    expect(
      plan.some(
        (slot) =>
          slot.startAt.getHours() === 13 && slot.startAt.getMinutes() < 60
      )
    ).toBe(false);
    expect(plan.at(-1)?.endAt.getHours()).toBeLessThanOrEqual(18);
  });

  test("los bloques se ordenan solos aunque lleguen invertidos", () => {
    const reversed = buildSlotPlan({
      ...morningAndAfternoon,
      timeBlocks: [...morningAndAfternoon.timeBlocks].reverse(),
    });

    expect(reversed).toHaveLength(27);
    expect(reversed[0]?.startAt.getHours()).toBe(8);
  });

  test("rechaza bloques que se solapan", () => {
    expect(() =>
      buildSlotPlan({
        ...baseInput,
        timeBlocks: [
          { label: "Turno Mañana", startTime: "08:00", endTime: "13:00" },
          { label: "Turno Tarde", startTime: "12:30", endTime: "18:00" },
        ],
      })
    ).toThrow(SlotPlanError);
  });

  test("timeBlocksEnvelope devuelve la apertura y el cierre del día", () => {
    expect(timeBlocksEnvelope(morningAndAfternoon.timeBlocks)).toEqual({
      startTime: "08:00",
      endTime: "18:00",
    });
  });
});

describe("slotsPerDay", () => {
  test("matches the generated plan for a single day", () => {
    expect(slotsPerDay(baseInput)).toBe(buildSlotPlan(baseInput).length);
  });
});

describe("rangesOverlap", () => {
  const at = (hour: number) => new Date(2026, 8, 1, hour, 0, 0, 0);

  test("detects partial overlap", () => {
    expect(rangesOverlap(at(9), at(11), at(10), at(12))).toBe(true);
  });

  test("treats touching edges as non-overlapping", () => {
    expect(rangesOverlap(at(9), at(10), at(10), at(11))).toBe(false);
  });
});

describe("specialtyNameForCode", () => {
  test("resolves known codes and ignores unknown ones", () => {
    // El nombre sale ahora de `specialties.v0.yaml`, no de un array de este
    // modulo: la prueba comprueba que el codigo resuelve contra el catalogo.
    expect(specialtyNameForCode("PEDIAT")).toBe("Pediatría");
    expect(specialtyNameForCode("NOPE")).toBeNull();
    expect(specialtyNameForCode(null)).toBeNull();
  });
});
