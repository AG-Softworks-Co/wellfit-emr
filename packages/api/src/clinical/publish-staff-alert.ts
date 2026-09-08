import { staffAlert } from "@ibt-his-platform/db/schema/clinical";
import { and, eq } from "drizzle-orm";

import type { Context } from "../context";
import { ALERT_KIND_SPECS, type AlertKind, dedupeKeyFor } from "./staff-alerts";

/**
 * Publicar y apagar avisos al personal.
 *
 * Es el punto por el que cualquier parte del sistema avisa a un servicio de
 * que tiene algo pendiente. El traspaso es su primer usuario y no el unico: la
 * gracia de tenerlo aparte es que el siguiente —una orden sin resultado, una
 * cama que lleva dos dias sin censar— no vuelva a inventarse su propia
 * bandeja.
 *
 * **Avisar nunca puede romper la operacion que avisa.** Si el aviso falla, el
 * traspaso ya se entrego y el paciente ya se movio: perder el aviso es malo,
 * pero deshacer un acto clinico porque no se pudo escribir una notificacion es
 * peor. Por eso todo pasa por `Safe`, igual que la auditoria.
 */

export interface PublishAlertInput {
  body: string;
  entityId: string;
  entityType: string;
  kind: AlertKind;
  /** Nulo avisa a toda la sede. */
  serviceUnitId: string | null;
  siteId: string;
  title: string;
}

/**
 * Crea el aviso si el hecho no estaba ya avisado.
 *
 * El indice unico sobre `dedupe_key` es la garantia de verdad; la consulta
 * previa solo evita el error esperado en el caso normal.
 */
export async function publishStaffAlert(
  context: Context,
  input: PublishAlertInput
): Promise<string | null> {
  const dedupeKey = dedupeKeyFor(input.kind, input.entityId);

  const [existing] = await context.db
    .select({ id: staffAlert.id })
    .from(staffAlert)
    .where(eq(staffAlert.dedupeKey, dedupeKey))
    .limit(1);

  if (existing) {
    return existing.id;
  }

  const id = crypto.randomUUID();
  await context.db.insert(staffAlert).values({
    body: input.body,
    dedupeKey,
    entityId: input.entityId,
    entityType: input.entityType,
    id,
    kind: input.kind,
    serviceUnitId: input.serviceUnitId,
    severity: ALERT_KIND_SPECS[input.kind].initialSeverity,
    siteId: input.siteId,
    status: "open",
    title: input.title,
  });

  return id;
}

/**
 * Apaga el aviso de un hecho que dejo de ser cierto.
 *
 * No lo borra: un aviso resuelto sigue diciendo que aquello paso y cuanto
 * tardo en atenderse, que es de lo poco que permite saber despues si la
 * bandeja sirve para algo.
 */
export async function resolveStaffAlert(
  context: Context,
  kind: AlertKind,
  entityId: string
): Promise<void> {
  await context.db
    .update(staffAlert)
    .set({ resolvedAt: new Date(), status: "resolved" })
    .where(
      and(
        eq(staffAlert.dedupeKey, dedupeKeyFor(kind, entityId)),
        eq(staffAlert.status, "open")
      )
    );
}

/** Publica sin dejar que un fallo del aviso tumbe la operacion que lo genera. */
export function publishStaffAlertSafe(
  context: Context,
  input: PublishAlertInput
): void {
  publishStaffAlert(context, input).catch(() => {
    /* Un aviso perdido no puede deshacer un acto clinico ya ocurrido. */
  });
}

/** Apaga sin dejar que un fallo del aviso tumbe la operacion que lo resuelve. */
export function resolveStaffAlertSafe(
  context: Context,
  kind: AlertKind,
  entityId: string
): void {
  resolveStaffAlert(context, kind, entityId).catch(() => {
    /* Igual que al publicar: el hecho ya ocurrio. */
  });
}
