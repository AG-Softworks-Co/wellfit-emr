import {
  availabilitySchedule,
  availabilitySlot,
  scheduleException,
} from "@ibt-his-platform/db/schema/scheduling";
import { and, eq, gt, lte } from "drizzle-orm";

import type { Context } from "../context";
import {
  DEFAULT_CANCELLATION_LEAD_MINUTES,
  decideSlotRelease,
} from "./slot-release";

/**
 * Reune lo que la politica necesita saber del cupo que ocupaba la cita: cuando
 * empieza, con cuanta antelacion exige republicar su parrilla, si esa parrilla
 * sigue activa y si una excepcion cubre la franja.
 *
 * Una cita de sobrecupo no tiene cupo asociado: no hay nada que republicar y
 * se responde con una decision neutra para que la salida sea siempre uniforme.
 */
export async function resolveSlotRelease(
  context: Context,
  appointmentId: string
): Promise<{
  decision: ReturnType<typeof decideSlotRelease> & { slotId: string | null };
}> {
  const now = new Date();

  const [slot] = await context.db
    .select({
      practitionerId: availabilitySlot.practitionerId,
      slotId: availabilitySlot.id,
      scheduleStatus: availabilitySchedule.status,
      leadMinutes: availabilitySchedule.cancellationLeadMinutes,
      startAt: availabilitySlot.startAt,
    })
    .from(availabilitySlot)
    .leftJoin(
      availabilitySchedule,
      eq(availabilitySlot.scheduleId, availabilitySchedule.id)
    )
    .where(eq(availabilitySlot.appointmentId, appointmentId))
    .limit(1);

  if (!slot) {
    return {
      decision: {
        action: "retire" as const,
        message:
          "La cita se canceló. No había cupo de agenda que devolver: era un sobrecupo.",
        minutesUntilSlot: 0,
        reason: "already_started" as const,
        slotId: null,
      },
    };
  }

  const [blocking] = slot.practitionerId
    ? await context.db
        .select({ exceptionId: scheduleException.id })
        .from(scheduleException)
        .where(
          and(
            eq(scheduleException.status, "active"),
            eq(scheduleException.practitionerId, slot.practitionerId),
            lte(scheduleException.startAt, slot.startAt),
            gt(scheduleException.endAt, slot.startAt)
          )
        )
        .limit(1)
    : [undefined];

  return {
    decision: {
      ...decideSlotRelease({
        leadMinutes: slot.leadMinutes ?? DEFAULT_CANCELLATION_LEAD_MINUTES,
        now,
        practitionerAvailable: !blocking,
        scheduleActive: (slot.scheduleStatus ?? "active") === "active",
        slotStartAt: slot.startAt,
      }),
      slotId: slot.slotId,
    },
  };
}
