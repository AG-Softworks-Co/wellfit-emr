import { auditEvent } from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { recordAuditEvent } from "../security/audit";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();

const auditEventSchema = z.object({
  actionCode: z.string(),
  channel: z.string(),
  encounterId: z.string().nullable(),
  entityId: z.string().nullable(),
  entityType: z.string(),
  id: z.number(),
  ipHash: z.string().nullable(),
  occurredAt: z.date(),
  patientId: z.string().nullable(),
  reasonCode: z.string().nullable(),
  resultCode: z.string(),
  userId: z.string(),
});

const auditResultCodeSchema = z.enum(["success", "denied", "failed"]);

/**
 * Legacy oRPC ingestion for `audit.write_internal`.
 * Prefer `recordAuditEvent` from `../security/audit` for server-side writes.
 * Server always sets `userId`, `channel`, `ipHash`, and `occurredAt`.
 */
const createAuditEventSchema = z.object({
  actionCode: nonEmptyStringSchema,
  encounterId: optionalNullableStringSchema,
  entityId: optionalNullableStringSchema,
  entityType: nonEmptyStringSchema,
  patientId: optionalNullableStringSchema,
  reasonCode: optionalNullableStringSchema,
  resultCode: auditResultCodeSchema,
});

const listAuditEventsSchema = z.object({
  actionCode: z.string().min(1).optional(),
  encounterId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  patientId: z.string().min(1).optional(),
  sortBy: z.enum(["occurredAt"]).default("occurredAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
  userId: z.string().min(1).optional(),
});

const listResponseSchema = z.object({
  items: z.array(auditEventSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

const createAuditEventProcedure = permissionProcedure(
  PERMISSIONS.AUDIT_WRITE_INTERNAL
)
  .input(createAuditEventSchema)
  .output(auditEventSchema)
  .handler(async ({ context, input }) => {
    const created = await recordAuditEvent(context, {
      actionCode: input.actionCode,
      encounterId: input.encounterId ?? null,
      entityId: input.entityId ?? null,
      entityType: input.entityType,
      patientId: input.patientId ?? null,
      reasonCode: input.reasonCode ?? null,
      resultCode: input.resultCode,
    });

    if (!created) {
      throw new ORPCError("UNAUTHORIZED");
    }

    return created;
  });

const listAuditEventsProcedure = permissionProcedure(PERMISSIONS.AUDIT_READ)
  .input(listAuditEventsSchema)
  .output(listResponseSchema)
  .handler(async ({ context, input }) => {
    const filters = [
      input.patientId ? eq(auditEvent.patientId, input.patientId) : undefined,
      input.encounterId
        ? eq(auditEvent.encounterId, input.encounterId)
        : undefined,
      input.userId ? eq(auditEvent.userId, input.userId) : undefined,
      input.actionCode
        ? eq(auditEvent.actionCode, input.actionCode)
        : undefined,
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(auditEvent.occurredAt)
        : desc(auditEvent.occurredAt);

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(auditEvent)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(auditEvent).where(where),
    ]);

    return {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

export interface AuditEventsRouter extends Record<string, AnyRouter> {
  create: typeof createAuditEventProcedure;
  list: typeof listAuditEventsProcedure;
}

export const auditEventsRouter: AuditEventsRouter = {
  create: createAuditEventProcedure,
  list: listAuditEventsProcedure,
};
