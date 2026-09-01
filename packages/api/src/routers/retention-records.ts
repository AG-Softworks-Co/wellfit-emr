import {
  legalHold,
  retentionRecord,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import { requireEntityListScope } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";
import { buildRetentionRecord, isRetentionClass } from "../services/retention";

const nonEmptyStringSchema = z.string().min(1);

const retentionRecordSchema = z.object({
  disposalEligibilityDate: z.date().nullable(),
  entityId: z.string(),
  entityType: z.string(),
  id: z.string(),
  legalHoldFlag: z.boolean(),
  retentionClass: z.string(),
  triggerDate: z.date(),
});

const createRetentionRecordSchema = z.object({
  entityId: nonEmptyStringSchema,
  entityType: nonEmptyStringSchema,
  legalHoldFlag: z.boolean().default(false),
  retentionClass: nonEmptyStringSchema.refine(isRetentionClass, {
    message: "Invalid retention class.",
  }),
  triggerDate: z.coerce.date(),
});

const listRetentionRecordsSchema = z.object({
  entityId: z.string().min(1).optional(),
  entityType: z.string().min(1).optional(),
  legalHoldFlag: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  sortDirection: z.enum(["asc", "desc"]).default("asc"),
});

const updateRetentionRecordSchema = z.object({
  entityId: nonEmptyStringSchema,
  entityType: nonEmptyStringSchema,
  id: nonEmptyStringSchema,
  legalHoldFlag: z.boolean(),
  retentionClass: nonEmptyStringSchema.refine(isRetentionClass, {
    message: "Invalid retention class.",
  }),
  triggerDate: z.coerce.date(),
});

const getByIdSchema = z.object({
  id: nonEmptyStringSchema,
});

const deleteByIdSchema = z.object({
  id: nonEmptyStringSchema,
});

const listResponseSchema = z.object({
  items: z.array(retentionRecordSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

const legalHoldSchema = z.object({
  createdAt: z.date(),
  entityId: z.string(),
  entityType: z.string(),
  id: z.string(),
  liftedAt: z.date().nullable(),
  liftedByUserId: z.string().nullable(),
  placedAt: z.date(),
  placedByUserId: z.string(),
  reason: z.string(),
  referenceNumber: z.string().nullable(),
  updatedAt: z.date(),
});

const placeLegalHoldSchema = z.object({
  entityId: nonEmptyStringSchema,
  entityType: nonEmptyStringSchema,
  reason: nonEmptyStringSchema,
  referenceNumber: z.string().optional(),
});

const liftLegalHoldSchema = z.object({
  id: nonEmptyStringSchema,
});

const listLegalHoldSchema = z.object({
  entityId: z.string().min(1).optional(),
  entityType: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
});

const listLegalHoldResponseSchema = z.object({
  items: z.array(legalHoldSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

const createRetentionRecordProcedure = permissionProcedure(
  PERMISSIONS.AUDIT_WRITE_INTERNAL
)
  .input(createRetentionRecordSchema)
  .output(retentionRecordSchema)
  .handler(async ({ context, input }) => {
    const record = buildRetentionRecord({
      entityId: input.entityId,
      entityType: input.entityType,
      retentionClass: input.retentionClass,
      triggerDate: input.triggerDate,
      legalHoldFlag: input.legalHoldFlag,
    });

    const [created] = await context.db
      .insert(retentionRecord)
      .values({
        ...record,
        id: crypto.randomUUID(),
      })
      .returning();

    return created ?? throwCreateError("retention record");
  });

const getRetentionRecordProcedure = permissionProcedure(PERMISSIONS.AUDIT_READ)
  .input(getByIdSchema)
  .output(retentionRecordSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(retentionRecord)
      .where(eq(retentionRecord.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Retention record not found.",
      });
    }

    return found;
  });

const listRetentionRecordsProcedure = permissionProcedure(
  PERMISSIONS.AUDIT_READ
)
  .input(listRetentionRecordsSchema)
  .output(listResponseSchema)
  .handler(async ({ context, input }) => {
    await requireEntityListScope(input);

    const filters = [
      input.entityType
        ? eq(retentionRecord.entityType, input.entityType)
        : undefined,
      input.entityId ? eq(retentionRecord.entityId, input.entityId) : undefined,
      input.legalHoldFlag === undefined
        ? undefined
        : eq(retentionRecord.legalHoldFlag, input.legalHoldFlag),
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(retentionRecord.triggerDate)
        : desc(retentionRecord.triggerDate);

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(retentionRecord)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(retentionRecord).where(where),
    ]);

    return {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

const updateRetentionRecordProcedure = permissionProcedure(
  PERMISSIONS.AUDIT_WRITE_INTERNAL
)
  .input(updateRetentionRecordSchema)
  .output(retentionRecordSchema)
  .handler(async ({ context, input }) => {
    const { id, ...values } = input;
    const recalculated = buildRetentionRecord({
      entityId: values.entityId,
      entityType: values.entityType,
      retentionClass: values.retentionClass,
      triggerDate: values.triggerDate,
      legalHoldFlag: values.legalHoldFlag,
    });

    const [updated] = await context.db
      .update(retentionRecord)
      .set({
        ...values,
        disposalEligibilityDate: recalculated.disposalEligibilityDate,
      })
      .where(eq(retentionRecord.id, id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", {
        message: "Retention record not found.",
      });
    }

    return updated;
  });

const deleteRetentionRecordProcedure = permissionProcedure(
  PERMISSIONS.AUDIT_WRITE_INTERNAL
)
  .input(deleteByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(retentionRecord)
      .where(eq(retentionRecord.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Retention record not found.",
      });
    }

    const activeHolds = await context.db
      .select()
      .from(legalHold)
      .where(
        and(
          eq(legalHold.entityType, existing.entityType),
          eq(legalHold.entityId, existing.entityId),
          isNull(legalHold.liftedAt)
        )
      )
      .limit(1);

    if (activeHolds.length > 0) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Cannot delete retention record with active legal hold.",
      });
    }

    await context.db
      .delete(retentionRecord)
      .where(eq(retentionRecord.id, input.id));
    return true;
  });

const placeLegalHoldProcedure = permissionProcedure(
  PERMISSIONS.AUDIT_WRITE_INTERNAL
)
  .input(placeLegalHoldSchema)
  .output(legalHoldSchema)
  .handler(async ({ context, input }) => {
    const userId = context.session.user.id;
    const result = await context.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(legalHold)
        .values({
          ...input,
          id: crypto.randomUUID(),
          placedAt: new Date(),
          placedByUserId: userId,
        })
        .returning();

      if (!created) {
        throwCreateError("legal hold");
      }

      const [existingRecord] = await tx
        .select()
        .from(retentionRecord)
        .where(
          and(
            eq(retentionRecord.entityType, input.entityType),
            eq(retentionRecord.entityId, input.entityId)
          )
        )
        .limit(1);

      if (existingRecord) {
        await tx
          .update(retentionRecord)
          .set({ legalHoldFlag: true })
          .where(eq(retentionRecord.id, existingRecord.id));
      } else {
        const record = buildRetentionRecord({
          entityId: input.entityId,
          entityType: input.entityType,
          retentionClass: "legal_hold",
          triggerDate: new Date(),
          legalHoldFlag: true,
        });
        await tx.insert(retentionRecord).values({
          ...record,
          id: crypto.randomUUID(),
        });
      }

      return created;
    });

    return result;
  });

const liftLegalHoldProcedure = permissionProcedure(
  PERMISSIONS.AUDIT_WRITE_INTERNAL
)
  .input(liftLegalHoldSchema)
  .output(legalHoldSchema)
  .handler(async ({ context, input }) => {
    const userId = context.session.user.id;
    const result = await context.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(legalHold)
        .set({
          liftedAt: new Date(),
          liftedByUserId: userId,
        })
        .where(eq(legalHold.id, input.id))
        .returning();

      if (!updated) {
        throw new ORPCError("NOT_FOUND", {
          message: "Legal hold not found.",
        });
      }

      const remainingHolds = await tx
        .select()
        .from(legalHold)
        .where(
          and(
            eq(legalHold.entityType, updated.entityType),
            eq(legalHold.entityId, updated.entityId),
            isNull(legalHold.liftedAt)
          )
        )
        .limit(1);

      if (remainingHolds.length === 0) {
        const [record] = await tx
          .select()
          .from(retentionRecord)
          .where(
            and(
              eq(retentionRecord.entityType, updated.entityType),
              eq(retentionRecord.entityId, updated.entityId)
            )
          )
          .limit(1);

        if (record) {
          await tx
            .update(retentionRecord)
            .set({ legalHoldFlag: false })
            .where(eq(retentionRecord.id, record.id));
        }
      }

      return updated;
    });

    return result;
  });

const listLegalHoldsProcedure = permissionProcedure(PERMISSIONS.AUDIT_READ)
  .input(listLegalHoldSchema)
  .output(listLegalHoldResponseSchema)
  .handler(async ({ context, input }) => {
    requireEntityListScope(input);
    const filters = [
      input.entityType ? eq(legalHold.entityType, input.entityType) : undefined,
      input.entityId ? eq(legalHold.entityId, input.entityId) : undefined,
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(legalHold)
        .where(where)
        .orderBy(desc(legalHold.placedAt))
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(legalHold).where(where),
    ]);

    return {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

const listActiveLegalHoldsProcedure = permissionProcedure(
  PERMISSIONS.AUDIT_READ
)
  .input(listLegalHoldSchema)
  .output(listLegalHoldResponseSchema)
  .handler(async ({ context, input }) => {
    requireEntityListScope(input);
    const filters = [
      input.entityType ? eq(legalHold.entityType, input.entityType) : undefined,
      input.entityId ? eq(legalHold.entityId, input.entityId) : undefined,
      isNull(legalHold.liftedAt),
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(legalHold)
        .where(where)
        .orderBy(desc(legalHold.placedAt))
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(legalHold).where(where),
    ]);

    return {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

export interface RetentionRecordsRouter extends Record<string, AnyRouter> {
  create: typeof createRetentionRecordProcedure;
  delete: typeof deleteRetentionRecordProcedure;
  get: typeof getRetentionRecordProcedure;
  liftLegalHold: typeof liftLegalHoldProcedure;
  list: typeof listRetentionRecordsProcedure;
  listActiveLegalHolds: typeof listActiveLegalHoldsProcedure;
  listLegalHolds: typeof listLegalHoldsProcedure;
  placeLegalHold: typeof placeLegalHoldProcedure;
  update: typeof updateRetentionRecordProcedure;
}

export const retentionRecordsRouter: RetentionRecordsRouter = {
  create: createRetentionRecordProcedure,
  delete: deleteRetentionRecordProcedure,
  get: getRetentionRecordProcedure,
  list: listRetentionRecordsProcedure,
  listActiveLegalHolds: listActiveLegalHoldsProcedure,
  listLegalHolds: listLegalHoldsProcedure,
  liftLegalHold: liftLegalHoldProcedure,
  placeLegalHold: placeLegalHoldProcedure,
  update: updateRetentionRecordProcedure,
};
