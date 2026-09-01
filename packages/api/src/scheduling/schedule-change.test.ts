import { describe, expect, test } from "bun:test";

import {
  type BookedSlotRef,
  buildDeactivationPlan,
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

describe("buildDeactivationPlan", () => {
  const boundary = new Date("2026-09-10T00:00:00");
  const slot = (
    id: string,
    iso: string,
    status: string,
    extra: Record<string, unknown> = {}
  ) => ({
    appointmentId: null,
    slotId: id,
    startAt: new Date(iso),
    status,
    ...extra,
  });

  test("un cupo agendado nunca se cierra: se reporta para reprogramar", () => {
    const plan = buildDeactivationPlan(
      [
        slot("libre", "2026-09-11T09:00:00", "available"),
        slot("tomado", "2026-09-11T10:00:00", "booked", {
          appointmentId: "cita-1",
          firstName: "Marta",
          lastName1: "Ruiz",
        }),
      ],
      boundary
    );

    expect(plan.freeSlotIds).toEqual(["libre"]);
    expect(plan.freeSlotIds).not.toContain("tomado");
    expect(plan.affectedAppointments).toHaveLength(1);
    expect(plan.affectedAppointments[0]?.patientName).toBe("Marta Ruiz");
  });

  test("los cupos anteriores al corte se conservan, libres u ocupados", () => {
    const plan = buildDeactivationPlan(
      [
        slot("pasado-libre", "2026-09-09T09:00:00", "available"),
        slot("pasado-tomado", "2026-09-09T10:00:00", "booked"),
        slot("futuro", "2026-09-11T09:00:00", "available"),
      ],
      boundary
    );

    expect(plan.freeSlotIds).toEqual(["futuro"]);
    expect(plan.pastSlotsPreserved).toBe(2);
    expect(plan.affectedAppointments).toHaveLength(0);
  });

  test("el corte es inclusivo: el propio dia entra en el alcance", () => {
    const plan = buildDeactivationPlan(
      [slot("justo", "2026-09-10T00:00:00", "available")],
      boundary
    );

    expect(plan.freeSlotIds).toEqual(["justo"]);
    expect(plan.pastSlotsPreserved).toBe(0);
  });

  test("un cupo ya cerrado no se vuelve a cerrar ni cuenta como cita", () => {
    const plan = buildDeactivationPlan(
      [slot("cerrado", "2026-09-11T09:00:00", "closed")],
      boundary
    );

    expect(plan.freeSlotIds).toHaveLength(0);
    expect(plan.affectedAppointments).toHaveLength(0);
  });

  test("las citas afectadas salen ordenadas por hora", () => {
    const plan = buildDeactivationPlan(
      [
        slot("tarde", "2026-09-11T16:00:00", "booked", { firstName: "Ana" }),
        slot("manana", "2026-09-11T08:00:00", "booked", { firstName: "Beto" }),
      ],
      boundary
    );

    expect(plan.affectedAppointments.map((a) => a.patientName)).toEqual([
      "Beto",
      "Ana",
    ]);
  });

  test("un paciente sin nombre no rompe el aviso", () => {
    const plan = buildDeactivationPlan(
      [slot("x", "2026-09-11T09:00:00", "booked")],
      boundary
    );

    expect(plan.affectedAppointments[0]?.patientName).toBe("Paciente");
  });
});
