import { describe, expect, test } from "bun:test";

import {
  type BookedSlotRef,
  describeScheduleChange,
  isWithinChangeWindow,
  planScheduleChange,
  scopeToChangeWindow,
} from "./schedule-change";
import type { PlannedSlot } from "./slot-generation";

const DAY = "2026-09-07";

function hora(hhmm: string): Date {
  return new Date(`${DAY}T${hhmm}:00.000-05:00`);
}

function planned(hhmm: string, durationMinutes = 30): PlannedSlot {
  return {
    startAt: hora(hhmm),
    endAt: new Date(hora(hhmm).getTime() + durationMinutes * 60_000),
  } as PlannedSlot;
}

function booked(hhmm: string, patientName = "Marta Quiroga"): BookedSlotRef {
  return {
    appointmentId: `apt-${hhmm}`,
    durationMinutes: 30,
    patientName,
    slotId: `slot-${hhmm}`,
    startAt: hora(hhmm),
  };
}

const free = (hhmm: string) => ({
  slotId: `slot-${hhmm}`,
  startAt: hora(hhmm),
});

describe("planScheduleChange", () => {
  test("sin cambios no crea ni borra nada", () => {
    const plan = planScheduleChange({
      bookedSlots: [booked("08:00")],
      freeSlots: [free("08:30")],
      plannedSlots: [planned("08:00"), planned("08:30")],
    });

    expect(plan.slotsToCreate).toHaveLength(0);
    expect(plan.removedSlotIds).toHaveLength(0);
    expect(plan.orphanedAppointments).toHaveLength(0);
    expect(plan.preservedAppointments).toBe(1);
  });

  test("ampliar la jornada solo crea cupos", () => {
    const plan = planScheduleChange({
      bookedSlots: [],
      freeSlots: [free("08:00")],
      plannedSlots: [planned("08:00"), planned("08:30"), planned("09:00")],
    });

    expect(plan.slotsToCreate).toHaveLength(2);
    expect(plan.removedSlotIds).toHaveLength(0);
  });

  test("recortar la jornada retira los cupos libres que sobran", () => {
    const plan = planScheduleChange({
      bookedSlots: [],
      freeSlots: [free("08:00"), free("08:30"), free("09:00")],
      plannedSlots: [planned("08:00")],
    });

    expect(plan.removedSlotIds).toEqual(["slot-08:30", "slot-09:00"]);
  });

  /**
   * El caso que obliga a que exista una vista previa: recortar la jornada
   * dejaría a un paciente citado a una hora que el profesional ya no atiende.
   */
  test("señala las citas que quedarían fuera del nuevo horario", () => {
    const plan = planScheduleChange({
      bookedSlots: [booked("08:00"), booked("11:00", "Pedro Díaz")],
      freeSlots: [],
      plannedSlots: [planned("08:00")],
    });

    expect(plan.orphanedAppointments).toHaveLength(1);
    expect(plan.orphanedAppointments[0]?.patientName).toBe("Pedro Díaz");
    expect(plan.preservedAppointments).toBe(1);
  });

  test("una cita que el nuevo horario sí cubre se conserva", () => {
    const plan = planScheduleChange({
      bookedSlots: [booked("08:00")],
      freeSlots: [],
      plannedSlots: [planned("08:00"), planned("08:30")],
    });

    expect(plan.orphanedAppointments).toHaveLength(0);
    expect(plan.preservedAppointments).toBe(1);
    expect(plan.slotsToCreate).toHaveLength(1);
  });

  /**
   * No se reencaja la cita en el hueco de al lado: mover a un paciente sin
   * avisarle es peor que decir que hay que reprogramarlo.
   */
  test("no reencaja una cita en un cupo cercano", () => {
    const plan = planScheduleChange({
      bookedSlots: [booked("08:00")],
      freeSlots: [],
      plannedSlots: [planned("08:15")],
    });

    expect(plan.orphanedAppointments).toHaveLength(1);
    expect(plan.slotsToCreate).toHaveLength(1);
  });

  test("no vuelve a crear un cupo que ya existe ocupado", () => {
    const plan = planScheduleChange({
      bookedSlots: [booked("08:00")],
      freeSlots: [],
      plannedSlots: [planned("08:00")],
    });

    expect(plan.slotsToCreate).toHaveLength(0);
  });

  test("cambiar la duración del cupo recoloca toda la jornada", () => {
    const plan = planScheduleChange({
      bookedSlots: [],
      freeSlots: [free("08:00"), free("08:30"), free("09:00")],
      plannedSlots: [planned("08:00", 20), planned("08:20", 20)],
    });

    expect(plan.removedSlotIds).toEqual(["slot-08:30", "slot-09:00"]);
    expect(plan.slotsToCreate).toHaveLength(1);
  });
});

describe("describeScheduleChange", () => {
  test("resume el cambio en una frase", () => {
    const plan = planScheduleChange({
      bookedSlots: [booked("08:00"), booked("11:00")],
      freeSlots: [free("09:00")],
      plannedSlots: [planned("08:00"), planned("08:30")],
    });

    const resumen = describeScheduleChange(plan);
    expect(resumen).toContain("1 cupos nuevos");
    expect(resumen).toContain("1 cupos libres retirados");
    expect(resumen).toContain("1 citas conservadas");
    expect(resumen).toContain("1 citas quedarían fuera");
  });

  test("omite lo que no aplica", () => {
    const resumen = describeScheduleChange(
      planScheduleChange({
        bookedSlots: [],
        freeSlots: [],
        plannedSlots: [planned("08:00")],
      })
    );

    expect(resumen).not.toContain("quedarían fuera");
    expect(resumen).not.toContain("conservadas");
  });
});

describe("ventana de aplicacion del cambio", () => {
  const lunes = new Date("2026-09-07T00:00:00.000-05:00");
  const martes = new Date("2026-09-08T00:00:00.000-05:00");

  test("sin limites acepta cualquier cupo", () => {
    expect(
      isWithinChangeWindow(hora("08:00"), { from: null, until: null })
    ).toBe(true);
  });

  test("un cupo anterior al corte queda fuera del cambio", () => {
    const previo = new Date("2026-09-06T08:00:00.000-05:00");
    expect(isWithinChangeWindow(previo, { from: lunes, until: null })).toBe(
      false
    );
    expect(
      isWithinChangeWindow(hora("08:00"), { from: lunes, until: null })
    ).toBe(true);
  });

  test("el limite superior es exclusivo", () => {
    expect(isWithinChangeWindow(martes, { from: lunes, until: martes })).toBe(
      false
    );
    expect(
      isWithinChangeWindow(hora("23:59"), { from: lunes, until: martes })
    ).toBe(true);
  });

  test("acotar deja intactas las citas fuera de la ventana", () => {
    const previa = {
      ...booked("08:00"),
      startAt: new Date("2026-09-01T08:00:00.000-05:00"),
    };
    const bookedSlots = scopeToChangeWindow([previa, booked("09:00")], {
      from: lunes,
      until: null,
    });

    const plan = planScheduleChange({
      bookedSlots,
      freeSlots: [],
      // La nueva jornada ya no cubre las 09:00.
      plannedSlots: [planned("10:00")],
    });

    expect(bookedSlots).toHaveLength(1);
    expect(plan.orphanedAppointments).toHaveLength(1);
    expect(plan.orphanedAppointments[0]?.slotId).toBe("slot-09:00");
  });
});
