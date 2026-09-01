import { describe, expect, test } from "bun:test";

import {
  APPOINTMENT_TRANSITIONS,
  canTransitionAppointment,
  patientHasOverlap,
} from "./appointment-lifecycle";

describe("APPOINTMENT_TRANSITIONS", () => {
  test("una cita programada puede confirmarse, llegar o no asistir", () => {
    expect(APPOINTMENT_TRANSITIONS.scheduled).toEqual([
      "confirmed",
      "arrived",
      "no-show",
    ]);
  });

  test("los estados finales no admiten mas transiciones", () => {
    expect(APPOINTMENT_TRANSITIONS.completed).toEqual([]);
    expect(APPOINTMENT_TRANSITIONS.cancelled).toEqual([]);
    expect(APPOINTMENT_TRANSITIONS["no-show"]).toEqual([]);
  });

  test("canTransitionAppointment acepta el camino feliz", () => {
    expect(canTransitionAppointment("scheduled", "confirmed")).toBe(true);
    expect(canTransitionAppointment("confirmed", "arrived")).toBe(true);
    expect(canTransitionAppointment("arrived", "completed")).toBe(true);
  });

  test("canTransitionAppointment bloquea saltos y retrocesos", () => {
    // No se puede atender a un paciente que aun no ha llegado.
    expect(canTransitionAppointment("scheduled", "completed")).toBe(false);
    // Una cita cancelada no revive.
    expect(canTransitionAppointment("cancelled", "confirmed")).toBe(false);
    // Un paciente en sala ya no puede marcarse como inasistente.
    expect(canTransitionAppointment("arrived", "no-show")).toBe(false);
    expect(canTransitionAppointment("desconocido", "arrived")).toBe(false);
  });
});

describe("patientHasOverlap", () => {
  const at = (hour: number, minutes = 0) =>
    new Date(2026, 8, 1, hour, minutes, 0, 0);

  const existing = [
    { id: "a", scheduledAt: at(9), durationMinutes: 30 },
    { id: "b", scheduledAt: at(14), durationMinutes: 60 },
  ];

  test("detecta un cruce parcial con una cita existente", () => {
    expect(patientHasOverlap(existing, at(9, 15), 30)).toBe(true);
    expect(patientHasOverlap(existing, at(14, 45), 30)).toBe(true);
  });

  test("permite reservar justo despues de otra cita", () => {
    expect(patientHasOverlap(existing, at(9, 30), 30)).toBe(false);
    expect(patientHasOverlap(existing, at(8, 30), 30)).toBe(false);
  });

  test("ignora la propia cita al reprogramarla", () => {
    expect(patientHasOverlap(existing, at(9), 30, "a")).toBe(false);
    expect(patientHasOverlap(existing, at(9), 30)).toBe(true);
  });

  test("sin citas previas nunca hay cruce", () => {
    expect(patientHasOverlap([], at(9), 30)).toBe(false);
  });
});
