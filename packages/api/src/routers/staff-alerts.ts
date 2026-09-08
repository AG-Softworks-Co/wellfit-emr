import { serviceUnit, staffAlert } from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { countBySeverity, rankAlerts } from "../clinical/staff-alerts";
import { recordAuditEventSafe } from "../security/audit";
import { requireSiteAccess } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

/*
  Avisos al personal.

  Contesta a «que tiene que atender este servicio ahora». No manda nada fuera
  del sistema —eso es `notifications`, que es para el paciente— y no se cierra
  leyendo: un aviso se apaga cuando el hecho que lo provoco deja de ser cierto,
  y quien lo publica es quien sabe cuando pasa eso.
*/

const ALERT_ENTITY = "staff_alert";

const idSchema = z.string().min(1);

const alertSchema = z.object({
  acknowledgedAt: z.date().nullable(),
  body: z.string(),
  createdAt: z.date(),
  effectiveSeverity: z.enum(["critical", "info", "warning"]),
  entityId: z.string(),
  entityType: z.string(),
  id: z.string(),
  kind: z.string(),
  minutesOpen: z.number(),
  serviceUnitId: z.string().nullable(),
  serviceUnitName: z.string().nullable(),
  severity: z.string(),
  status: z.string(),
  title: z.string(),
});

/**
 * Lo abierto de una sede, opcionalmente acotado a un servicio.
 *
 * Sin acotar devuelve **toda la sede**: quien coordina necesita ver lo que
 * ninguna unidad concreta esta mirando, que es donde se quedan las cosas.
 */
const listProcedure = permissionProcedure(PERMISSIONS.CLINICAL_RECORDS_READ)
  .input(
    z.object({
      /** Vacio devuelve la sede entera. */
      serviceUnitIds: z.array(idSchema).optional(),
      siteId: idSchema,
    })
  )
  .output(
    z.object({
      alerts: z.array(alertSchema),
      counts: z.object({
        critical: z.number(),
        info: z.number(),
        warning: z.number(),
      }),
      total: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    await requireSiteAccess(
      context,
      input.siteId,
      PERMISSIONS.CLINICAL_RECORDS_READ
    );

    const rows = await context.db
      .select({
        acknowledgedAt: staffAlert.acknowledgedAt,
        body: staffAlert.body,
        createdAt: staffAlert.createdAt,
        entityId: staffAlert.entityId,
        entityType: staffAlert.entityType,
        id: staffAlert.id,
        kind: staffAlert.kind,
        serviceUnitId: staffAlert.serviceUnitId,
        serviceUnitName: serviceUnit.name,
        severity: staffAlert.severity,
        status: staffAlert.status,
        title: staffAlert.title,
      })
      .from(staffAlert)
      .leftJoin(serviceUnit, eq(serviceUnit.id, staffAlert.serviceUnitId))
      .where(
        and(
          eq(staffAlert.siteId, input.siteId),
          eq(staffAlert.status, "open"),
          input.serviceUnitIds && input.serviceUnitIds.length > 0
            ? inArray(staffAlert.serviceUnitId, input.serviceUnitIds)
            : undefined
        )
      );

    /*
      La gravedad se calcula al leer, no se congela al crear: un traspaso sin
      aceptar a los cinco minutos es normal y a la hora ya no, y eso no puede
      depender de que un trabajo en segundo plano haya corrido.
    */
    const ranked = rankAlerts(rows);

    return {
      alerts: ranked,
      counts: countBySeverity(ranked),
      total: ranked.length,
    };
  });

/**
 * «Estoy en ello».
 *
 * No cierra el aviso: lo cierra el hecho. Sirve para que dos personas no
 * atiendan lo mismo a la vez, que es lo unico que resuelve marcar algo como
 * visto en una bandeja compartida.
 */
const acknowledgeProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(z.object({ id: idSchema }))
  .output(z.object({ acknowledgedAt: z.date(), id: z.string() }))
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(staffAlert)
      .where(eq(staffAlert.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Aviso no encontrado." });
    }

    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.CLINICAL_RECORDS_WRITE
    );

    if (existing.status !== "open") {
      throw new ORPCError("BAD_REQUEST", {
        message: "Este aviso ya no está abierto.",
      });
    }

    /*
      El primero que lo toma se queda. Reasignarlo con cada pulsación borraría
      quién lo cogió primero, que es justo lo que se quiere saber.
    */
    const acknowledgedAt = existing.acknowledgedAt ?? new Date();
    if (!existing.acknowledgedAt) {
      await context.db
        .update(staffAlert)
        .set({ acknowledgedAt, acknowledgedBy: context.session.user.id })
        .where(eq(staffAlert.id, input.id));
    }

    recordAuditEventSafe(context, {
      actionCode: "clinical.staff_alert.acknowledge",
      entityId: input.id,
      entityType: ALERT_ENTITY,
      resultCode: "success",
    });

    return { acknowledgedAt, id: input.id };
  });

export interface StaffAlertsRouter extends Record<string, AnyRouter> {
  acknowledge: typeof acknowledgeProcedure;
  list: typeof listProcedure;
}

export const staffAlertsRouter: StaffAlertsRouter = {
  acknowledge: acknowledgeProcedure,
  list: listProcedure,
};
