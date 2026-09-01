import { db } from "@wellfit-emr/db";
import { appointment, patient, site } from "@wellfit-emr/db/schema/clinical";
import { and, eq, gte, inArray, isNull, lt } from "drizzle-orm";

import {
  DEFAULT_NO_SHOW_GRACE_MINUTES,
  selectNoShowAppointments,
} from "../scheduling/no-show";

/**
 * Cierra las inasistencias del dia en TODAS las sedes.
 *
 * Marcar a mano se olvida: si nadie lo hace, la agenda de ayer queda llena de
 * citas «programadas» que nunca ocurrieron y el indicador de inasistencia
 * miente hacia abajo — justo el numero que una IPS necesita mirar para saber
 * si sus recordatorios funcionan.
 *
 * Pensado para un programador de tareas externo (cron, Task Scheduler de
 * Windows, un job del proveedor), corrido a diario. No se mete un scheduler
 * dentro del proceso del servidor a proposito: con varias instancias, cada una
 * lanzaria el suyo.
 *
 * Uso:
 *   bun packages/api/src/jobs/close-no-shows.ts            # simulacion
 *   bun packages/api/src/jobs/close-no-shows.ts --apply    # marca de verdad
 *   bun packages/api/src/jobs/close-no-shows.ts --apply --days 3
 *
 * Es idempotente: correrlo dos veces no cambia nada la segunda. Se puede
 * programar sin miedo a solapes.
 *
 * ponytail: las marcas automaticas NO escriben audit_event — la tabla exige
 * userId NOT NULL con FK a user y el job corre fuera de toda sesion. El
 * marcado manual por router si audita. Cuando el cumplimiento exija traza,
 * agregar un usuario de sistema y auditar aqui.
 */

interface JobOptions {
  apply: boolean;
  days: number;
  graceMinutes: number;
}

function parseOptions(argv: readonly string[]): JobOptions {
  const numberAfter = (flag: string, fallback: number): number => {
    const index = argv.indexOf(flag);
    if (index === -1) {
      return fallback;
    }
    const parsed = Number(argv[index + 1]);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  return {
    apply: argv.includes("--apply"),
    days: Math.max(1, Math.min(30, numberAfter("--days", 1))),
    graceMinutes: Math.max(
      15,
      numberAfter("--grace", DEFAULT_NO_SHOW_GRACE_MINUTES)
    ),
  };
}

function log(message: string): void {
  process.stdout.write(`[close-no-shows] ${message}\n`);
}

export async function runCloseNoShows(options: JobOptions): Promise<number> {
  const now = new Date();

  const from = new Date(now);
  from.setDate(from.getDate() - options.days);
  from.setHours(0, 0, 0, 0);

  const rows = await db
    .select({
      durationMinutes: appointment.durationMinutes,
      encounterId: appointment.encounterId,
      firstName: patient.firstName,
      id: appointment.id,
      lastName1: patient.lastName1,
      scheduledAt: appointment.scheduledAt,
      siteName: site.name,
      status: appointment.status,
    })
    .from(appointment)
    .leftJoin(patient, eq(appointment.patientId, patient.id))
    .leftJoin(site, eq(appointment.siteId, site.id))
    .where(
      and(
        gte(appointment.scheduledAt, from),
        lt(appointment.scheduledAt, now),
        inArray(appointment.status, ["scheduled", "confirmed"])
      )
    );

  const pending = selectNoShowAppointments(rows, now, options.graceMinutes);

  log(
    `${rows.length} citas revisadas desde ${from.toISOString().slice(0, 10)}; ${pending.length} para marcar.`
  );

  for (const row of pending.slice(0, 20)) {
    // Sin nombres ni documentos: el log del scheduler no es historia clínica
    // y queda en discos que no controla la IPS.
    const full = rows.find((candidate) => candidate.id === row.id);
    log(
      `  ${row.scheduledAt.toISOString().slice(0, 16).replace("T", " ")} · ${full?.siteName ?? "sede"}`
    );
  }
  if (pending.length > 20) {
    log(`  … y ${pending.length - 20} más.`);
  }

  if (pending.length === 0) {
    log("Nada que marcar.");
    return 0;
  }

  if (!options.apply) {
    log("Simulación: no se modificó nada. Repita con --apply.");
    return 0;
  }

  /*
   * Re-chequea estado y encounter en el propio UPDATE: entre el SELECT y
   * aqui pudo entrar un check-in o abrirse una atencion, y la invariante del
   * modulo puro es que una cita en la que el paciente estuvo nunca se marca.
   * El conteo real sale de las filas que la propia sentencia toco.
   */
  const updated = await db
    .update(appointment)
    .set({ status: "no-show" })
    .where(
      and(
        inArray(
          appointment.id,
          pending.map((row) => row.id)
        ),
        inArray(appointment.status, ["scheduled", "confirmed"]),
        isNull(appointment.encounterId)
      )
    )
    .returning({ id: appointment.id });

  log(`${updated.length} citas marcadas como inasistencia.`);
  return updated.length;
}

if (import.meta.main) {
  runCloseNoShows(parseOptions(process.argv.slice(2)))
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      process.stderr.write(
        `[close-no-shows] ERROR: ${error instanceof Error ? error.message : String(error)}\n`
      );
      process.exit(1);
    });
}
