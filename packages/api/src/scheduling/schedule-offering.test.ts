import { describe, expect, test } from "bun:test";

import {
  isServiceLevelSchedule,
  requiresPractitionerAtBooking,
  resolveBookingPractitionerId,
  resolveReschedulePractitionerId,
} from "./schedule-offering";

describe("schedule-offering", () => {
  test("service-level schedule when practitioner absent", () => {
    expect(isServiceLevelSchedule(null)).toBe(true);
    expect(isServiceLevelSchedule(undefined)).toBe(true);
    expect(isServiceLevelSchedule("pra-1")).toBe(false);
  });

  test("MF requires practitioner at booking", () => {
    expect(requiresPractitionerAtBooking("MEDFAM")).toBe(true);
    expect(requiresPractitionerAtBooking("CARDIO")).toBe(false);
  });

  test("practitioner-level slot inherits practitioner", () => {
    expect(
      resolveBookingPractitionerId({
        slotPractitionerId: "pra-1",
        specialtyCode: "CARDIO",
      })
    ).toBe("pra-1");
  });

  test("service-level slot resolves from booking input", () => {
    expect(
      resolveBookingPractitionerId({
        slotPractitionerId: null,
        requestedPractitionerId: "pra-2",
        specialtyCode: "CARDIO",
      })
    ).toBe("pra-2");
  });

  test("service-level slot rejects missing practitioner", () => {
    expect(() =>
      resolveBookingPractitionerId({
        slotPractitionerId: null,
        specialtyCode: "CARDIO",
      })
    ).toThrow("SERVICE_LEVEL_PRACTITIONER_REQUIRED");
  });

  test("MF rejects missing practitioner even on nominative slot edge", () => {
    expect(() =>
      resolveBookingPractitionerId({
        slotPractitionerId: null,
        specialtyCode: "MEDFAM",
      })
    ).toThrow("PRIMARY_CARE_PRACTITIONER_REQUIRED");
  });
});

describe("resolveReschedulePractitionerId", () => {
  test("keeps the appointment practitioner when the target slot is service-level", () => {
    expect(
      resolveReschedulePractitionerId({
        slotPractitionerId: null,
        currentPractitionerId: "prac-1",
        specialtyCode: "MEDINT",
      })
    ).toBe("prac-1");
  });

  test("a nominated target slot wins over the current practitioner", () => {
    expect(
      resolveReschedulePractitionerId({
        slotPractitionerId: "prac-2",
        currentPractitionerId: "prac-1",
        specialtyCode: "MEDINT",
      })
    ).toBe("prac-2");
  });

  test("an explicit request wins over the current practitioner", () => {
    expect(
      resolveReschedulePractitionerId({
        slotPractitionerId: null,
        currentPractitionerId: "prac-1",
        requestedPractitionerId: "prac-3",
        specialtyCode: "MEDINT",
      })
    ).toBe("prac-3");
  });

  test("never resolves to null: throws when no practitioner is available", () => {
    expect(() =>
      resolveReschedulePractitionerId({
        slotPractitionerId: null,
        currentPractitionerId: null,
        specialtyCode: "MEDINT",
      })
    ).toThrow();
  });

  test("primary care still demands an explicit practitioner", () => {
    expect(() =>
      resolveReschedulePractitionerId({
        slotPractitionerId: null,
        currentPractitionerId: null,
        specialtyCode: "MEDFAM",
      })
    ).toThrow("PRIMARY_CARE_PRACTITIONER_REQUIRED");
  });
});
