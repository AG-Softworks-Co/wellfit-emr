import { describe, expect, test } from "bun:test";

import {
  DEFAULT_REMINDER_LEAD_HOURS,
  isDue,
  isExpired,
  type PendingNotification,
  planReminder,
  selectForDispatch,
} from "./schedule-rules";

const NOW = new Date("2026-10-01T10:00:00.000Z");
const hoursFromNow = (hours: number) =>
  new Date(NOW.getTime() + hours * 3_600_000);

describe("planReminder", () => {
  test("programa el aviso 24 h antes", () => {
    const plan = planReminder(hoursFromNow(72), NOW);
    expect(plan.scheduledFor?.toISOString()).toBe(
      hoursFromNow(48).toISOString()
    );
  });

  /**
   * Una cita para dentro de dos horas no puede programar su recordatorio para
   * ayer: nunca se dispararía y el paciente no recibiría nada.
   */
  test("una cita muy próxima recuerda de inmediato", () => {
    const plan = planReminder(hoursFromNow(2), NOW);
    expect(plan.scheduledFor?.toISOString()).toBe(NOW.toISOString());
    expect(plan.reason).toContain("de inmediato");
  });

  test("justo en el margen sale de inmediato", () => {
    const plan = planReminder(hoursFromNow(DEFAULT_REMINDER_LEAD_HOURS), NOW);
    expect(plan.scheduledFor?.toISOString()).toBe(NOW.toISOString());
  });

  test("una cita pasada no programa nada", () => {
    const plan = planReminder(hoursFromNow(-1), NOW);
    expect(plan.scheduledFor).toBeNull();
    expect(plan.reason).toContain("ya pasó");
  });

  test("el margen es configurable", () => {
    const plan = planReminder(hoursFromNow(72), NOW, 48);
    expect(plan.scheduledFor?.toISOString()).toBe(
      hoursFromNow(24).toISOString()
    );
  });
});

function notification(
  overrides: Partial<PendingNotification> = {}
): PendingNotification {
  return {
    appointmentAt: hoursFromNow(24),
    id: "n-1",
    scheduledFor: NOW,
    status: "pending",
    ...overrides,
  };
}

describe("isDue", () => {
  test("está vencido cuando le llegó la hora", () => {
    expect(isDue(notification({ scheduledFor: hoursFromNow(-1) }), NOW)).toBe(
      true
    );
  });

  test("no está vencido si aún falta", () => {
    expect(isDue(notification({ scheduledFor: hoursFromNow(1) }), NOW)).toBe(
      false
    );
  });

  test("lo que ya no está pendiente no vuelve a salir", () => {
    expect(isDue(notification({ status: "sent" }), NOW)).toBe(false);
  });
});

describe("isExpired", () => {
  /** Un recordatorio que llega después de la cita molesta y ensucia el registro. */
  test("caduca cuando la cita ya pasó", () => {
    expect(
      isExpired(notification({ appointmentAt: hoursFromNow(-2) }), NOW)
    ).toBe(true);
  });

  test("no caduca dentro del margen de gracia", () => {
    const casi = new Date(NOW.getTime() - 5 * 60_000);
    expect(isExpired(notification({ appointmentAt: casi }), NOW)).toBe(false);
  });

  test("un aviso sin cita asociada nunca caduca por esta vía", () => {
    expect(isExpired(notification({ appointmentAt: null }), NOW)).toBe(false);
  });
});

describe("selectForDispatch", () => {
  test("separa lo que se manda de lo que caduca", () => {
    const decision = selectForDispatch(
      [
        notification({ id: "manda", scheduledFor: hoursFromNow(-1) }),
        notification({
          appointmentAt: hoursFromNow(-3),
          id: "caduca",
          scheduledFor: hoursFromNow(-4),
        }),
        notification({ id: "espera", scheduledFor: hoursFromNow(5) }),
        notification({ id: "ya-enviado", status: "sent" }),
      ],
      NOW
    );

    expect(decision.dispatch.map((n) => n.id)).toEqual(["manda"]);
    expect(decision.expire.map((n) => n.id)).toEqual(["caduca"]);
  });

  /**
   * Caducar pesa más que despachar: si la cita ya pasó, da igual que al aviso
   * le hubiera llegado la hora.
   */
  test("una cita pasada caduca aunque estuviera vencida para envío", () => {
    const decision = selectForDispatch(
      [
        notification({
          appointmentAt: hoursFromNow(-2),
          scheduledFor: hoursFromNow(-26),
        }),
      ],
      NOW
    );

    expect(decision.dispatch).toHaveLength(0);
    expect(decision.expire).toHaveLength(1);
  });

  test("una bandeja vacía no produce nada", () => {
    expect(selectForDispatch([], NOW)).toEqual({ dispatch: [], expire: [] });
  });
});
