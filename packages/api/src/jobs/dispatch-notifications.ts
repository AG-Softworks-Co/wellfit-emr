import { db } from "@wellfit-emr/db";
import { notification } from "@wellfit-emr/db/schema/clinical";
import { and, eq, inArray, sql } from "drizzle-orm";

import { selectForDispatch } from "../notifications/schedule-rules";
import { maskRecipient } from "../notifications/templates";

/**
 * Despacha la bandeja de avisos.
 *
 * **No hay proveedor de SMS ni de correo configurado en este proyecto.** Eso no
 * se disimula: sin transporte, el aviso no se marca «enviado» —seria mentir en
 * un registro que despues alguien va a auditar— sino que se deja pendiente y se
 * lista para que el mostrador llame. Es como opera de hecho buena parte de las
 * IPS, y el dato de «se intento avisar» queda igual de trazable.
 *
 * Cuando se conecte un proveedor, se implementa `Transport` y se registra en
 * `resolveTransport`. Nada mas cambia: la bandeja, los estados y la interfaz ya
 * estan.
 *
 * Uso:
 *   bun packages/api/src/jobs/dispatch-notifications.ts
 *   bun packages/api/src/jobs/dispatch-notifications.ts --apply
 */

export interface OutboundMessage {
  body: string;
  channel: string;
  recipient: string;
  subject: string;
}

export interface Transport {
  name: string;
  send(message: OutboundMessage): Promise<void>;
  supports(channel: string): boolean;
}

/**
 * Devuelve el transporte configurado, o `null`.
 *
 * Se decide por variables de entorno para que conectar un proveedor no obligue
 * a tocar codigo de negocio. Hoy no hay ninguna definida y devuelve `null` a
 * proposito.
 */
export function resolveTransport(
  env: Record<string, string | undefined> = process.env
): Transport | null {
  if (env.NOTIFICATIONS_TRANSPORT === undefined) {
    return null;
  }

  /*
   * Punto de extension. Un proveedor real se implementaria aqui:
   *   if (env.NOTIFICATIONS_TRANSPORT === "twilio") { return twilioTransport(env); }
   * Mientras no exista, se prefiere fallar claro antes que fingir un envio.
   */
  throw new Error(
    `Transporte de notificaciones «${env.NOTIFICATIONS_TRANSPORT}» declarado pero no implementado.`
  );
}

function log(message: string): void {
  process.stdout.write(`[notifications] ${message}\n`);
}

type OutboxRow = OutboundMessage & { id: string };

/** Envía uno y registra el resultado; nunca deja el aviso en un estado ambiguo. */
async function sendOne(row: OutboxRow, transport: Transport): Promise<boolean> {
  try {
    await transport.send(row);
    await db
      .update(notification)
      .set({
        attempts: sql`${notification.attempts} + 1`,
        sentAt: new Date(),
        status: "sent",
      })
      .where(eq(notification.id, row.id));
    return true;
  } catch (error) {
    await db
      .update(notification)
      .set({
        attempts: sql`${notification.attempts} + 1`,
        failureReason: error instanceof Error ? error.message : String(error),
        status: "failed",
      })
      .where(eq(notification.id, row.id));
    return false;
  }
}

async function sendAll(
  candidates: readonly (OutboxRow | undefined)[],
  transport: Transport,
  apply: boolean
): Promise<number> {
  let dispatched = 0;

  for (const row of candidates) {
    if (!(row && transport.supports(row.channel))) {
      continue;
    }
    if (apply) {
      if (await sendOne(row, transport)) {
        dispatched++;
      }
    } else {
      dispatched++;
    }
  }

  return dispatched;
}

export async function runDispatch(options: {
  apply: boolean;
}): Promise<{ dispatched: number; expired: number; pending: number }> {
  const now = new Date();

  const rows = await db
    .select({
      /*
       * La caducidad se decide con la hora de la CITA (desnormalizada al
       * encolar), no con `scheduledFor` del aviso: un recordatorio programado
       * T-24h caducaría 15 minutos después de su hora programada — 24 horas
       * antes de la cita — y el motivo registrado sería falso.
       */
      appointmentAt: notification.appointmentAt,
      body: notification.body,
      channel: notification.channel,
      id: notification.id,
      recipient: notification.recipient,
      scheduledFor: notification.scheduledFor,
      status: notification.status,
      subject: notification.subject,
    })
    .from(notification)
    .where(eq(notification.status, "pending"));

  const decision = selectForDispatch(rows, now);
  const transport = resolveTransport();

  log(
    `${rows.length} pendientes · ${decision.dispatch.length} por enviar · ${decision.expire.length} caducados.`
  );

  if (options.apply && decision.expire.length > 0) {
    await db
      .update(notification)
      .set({
        failureReason: "La cita ya pasó: el aviso dejó de tener sentido.",
        status: "expired",
      })
      .where(
        and(
          inArray(
            notification.id,
            decision.expire.map((row) => row.id)
          ),
          /* Guard de estado: entre el SELECT y aquí un aviso pudo ser
           * cancelado por el router — no se pisa esa decisión. */
          eq(notification.status, "pending")
        )
      );
  }

  if (!transport) {
    log(
      "Sin transporte configurado: los avisos quedan pendientes para llamada. Véalos en Appointments › Avisos (/appointments/avisos)."
    );
    for (const row of decision.dispatch.slice(0, 10)) {
      log(`  ${row.channel} → ${maskRecipient(row.recipient)}`);
    }
    return {
      dispatched: 0,
      expired: options.apply ? decision.expire.length : 0,
      pending: decision.dispatch.length,
    };
  }

  /* Los elementos de decision.dispatch SON las filas de rows — sin find. */
  const dispatched = await sendAll(decision.dispatch, transport, options.apply);

  log(`${dispatched} avisos enviados por ${transport.name}.`);
  return {
    dispatched,
    expired: options.apply ? decision.expire.length : 0,
    pending: decision.dispatch.length - dispatched,
  };
}

if (import.meta.main) {
  runDispatch({ apply: process.argv.includes("--apply") })
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      process.stderr.write(
        `[notifications] ERROR: ${error instanceof Error ? error.message : String(error)}\n`
      );
      process.exit(1);
    });
}
