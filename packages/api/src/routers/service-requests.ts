import {
  diagnosticReport,
  serviceRequest,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  NO_PRACTITIONER_SCOPE_MESSAGE,
  patientOfPractitionerCondition,
} from "../clinical/my-patients";
import { recordAuthorizationSuccess } from "../security/audit";
import {
  requireActor,
  requireEncounterAccess,
  requirePatientOrEncounterListScope,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  encounterScopedProcedure,
  permissionProcedure,
} from "../security/procedures";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();

const serviceRequestSchema = z.object({
  encounterId: z.string(),
  id: z.string(),
  patientId: z.string(),
  priority: z.string(),
  requestCode: z.string(),
  requestType: z.string(),
  requestedAt: z.date(),
  requestedBy: z.string(),
  status: z.string(),
});

const createServiceRequestSchema = z.object({
  encounterId: nonEmptyStringSchema,
  patientId: nonEmptyStringSchema,
  priority: nonEmptyStringSchema,
  requestCode: nonEmptyStringSchema,
  requestType: nonEmptyStringSchema,
  requestedAt: z.coerce.date(),
  requestedBy: nonEmptyStringSchema,
  status: nonEmptyStringSchema.default("active"),
});

const listServiceRequestsSchema = z.object({
  encounterId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  patientId: z.string().min(1).optional(),
  sortBy: z.enum(["requestedAt"]).default("requestedAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
  status: z.string().min(1).optional(),
});

const diagnosticReportSchema = z.object({
  conclusionText: z.string().nullable(),
  encounterId: z.string(),
  id: z.string(),
  issuedAt: z.date(),
  performerOrgId: z.string().nullable(),
  reportType: z.string(),
  requestId: z.string(),
  status: z.string(),
});

const createDiagnosticReportSchema = z.object({
  conclusionText: optionalNullableStringSchema,
  encounterId: nonEmptyStringSchema,
  issuedAt: z.coerce.date(),
  performerOrgId: optionalNullableStringSchema,
  reportType: nonEmptyStringSchema,
  requestId: nonEmptyStringSchema,
  status: nonEmptyStringSchema.default("final"),
});

const getDiagnosticReportSchema = z.object({
  requestId: nonEmptyStringSchema,
});

const listReportsSchema = z.object({
  encounterId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  requestId: z.string().min(1).optional(),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
});

const listResponseSchema = z.object({
  items: z.array(serviceRequestSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

const listReportsResponseSchema = z.object({
  items: z.array(diagnosticReportSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

const createServiceRequestProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(createServiceRequestSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_WRITE,
      (input) =>
        (input as z.infer<typeof createServiceRequestSchema>).encounterId
    )
  )
  .output(serviceRequestSchema)
  .handler(async ({ context, input }) => {
    const [created] = await context.db
      .insert(serviceRequest)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    return created ?? throwCreateError("service request");
  });

const listServiceRequestsProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(listServiceRequestsSchema)
  .output(listResponseSchema)
  .handler(async ({ context, input }) => {
    /*
      Sin paciente ni atencion, la lista es la de **sus pacientes**.

      Antes esa combinacion era un error —«Provide patientId or encounterId»— y
      la pantalla se abria rota, aunque es el caso normal: quien entra por el
      menu no viene de ningun paciente. Ver `clinical/my-patients.ts`.
    */
    const actor = await requireActor(context);
    const unfiltered = !(input.patientId || input.encounterId);

    if (unfiltered) {
      if (!actor.practitionerId) {
        throw new ORPCError("BAD_REQUEST", {
          message: NO_PRACTITIONER_SCOPE_MESSAGE,
        });
      }
    } else {
      await requirePatientOrEncounterListScope(context, input, "read");
    }

    const filters = [
      input.patientId
        ? eq(serviceRequest.patientId, input.patientId)
        : undefined,
      input.encounterId
        ? eq(serviceRequest.encounterId, input.encounterId)
        : undefined,
      input.status ? eq(serviceRequest.status, input.status) : undefined,
      unfiltered && actor.practitionerId
        ? patientOfPractitionerCondition(
            context.db,
            actor.practitionerId,
            serviceRequest.patientId
          )
        : undefined,
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(serviceRequest.requestedAt)
        : desc(serviceRequest.requestedAt);

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(serviceRequest)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(serviceRequest).where(where),
    ]);

    const result = {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_READ, {
      entityType: "service_request",
      entityId: input.encounterId ?? input.patientId ?? null,
      patientId: input.patientId ?? null,
      encounterId: input.encounterId ?? null,
    });

    return result;
  });

const createDiagnosticReportProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(createDiagnosticReportSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_WRITE,
      (input) =>
        (input as z.infer<typeof createDiagnosticReportSchema>).encounterId
    )
  )
  .output(diagnosticReportSchema)
  .handler(async ({ context, input }) => {
    const [created] = await context.db
      .insert(diagnosticReport)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    return created ?? throwCreateError("diagnostic report");
  });

const getDiagnosticReportProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(getDiagnosticReportSchema)
  .output(diagnosticReportSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(diagnosticReport)
      .where(eq(diagnosticReport.requestId, input.requestId))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Diagnostic report not found.",
      });
    }

    await requireEncounterAccess(context, found.encounterId, "read");

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_READ, {
      entityType: "diagnostic_report",
      entityId: found.id,
      patientId: null,
      encounterId: found.encounterId,
    });

    return found;
  });

const deleteByIdSchema = z.object({
  id: nonEmptyStringSchema,
});

const getServiceRequestProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(deleteByIdSchema)
  .output(serviceRequestSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(serviceRequest)
      .where(eq(serviceRequest.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Service request not found.",
      });
    }

    await requireEncounterAccess(context, found.encounterId, "read");

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_READ, {
      entityType: "service_request",
      entityId: found.id,
      patientId: found.patientId,
      encounterId: found.encounterId,
    });

    return found;
  });

const deleteServiceRequestProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(deleteByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(serviceRequest)
      .where(eq(serviceRequest.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Service request not found.",
      });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    await context.db
      .delete(serviceRequest)
      .where(eq(serviceRequest.id, input.id));

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_WRITE, {
      entityType: "service_request",
      entityId: existing.id,
      patientId: existing.patientId,
      encounterId: existing.encounterId,
    });

    return true;
  });

const deleteDiagnosticReportProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(deleteByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(diagnosticReport)
      .where(eq(diagnosticReport.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Diagnostic report not found.",
      });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    await context.db
      .delete(diagnosticReport)
      .where(eq(diagnosticReport.id, input.id));

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_WRITE, {
      entityType: "diagnostic_report",
      entityId: existing.id,
      patientId: null,
      encounterId: existing.encounterId,
    });

    return true;
  });

const listReportsProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(listReportsSchema)
  .output(listReportsResponseSchema)
  .handler(async ({ context, input }) => {
    if (!(input.encounterId || input.requestId)) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Provide encounterId or requestId.",
      });
    }

    let auditEncounterId: string | null = input.encounterId ?? null;
    let auditPatientId: string | null = null;

    if (input.encounterId) {
      await requireEncounterAccess(context, input.encounterId, "read");
    } else if (input.requestId) {
      const [request] = await context.db
        .select({
          encounterId: serviceRequest.encounterId,
          patientId: serviceRequest.patientId,
        })
        .from(serviceRequest)
        .where(eq(serviceRequest.id, input.requestId))
        .limit(1);

      if (!request) {
        throw new ORPCError("NOT_FOUND", {
          message: "Service request not found.",
        });
      }

      await requireEncounterAccess(context, request.encounterId, "read");
      auditEncounterId = request.encounterId;
      auditPatientId = request.patientId;
    }

    const filters = [
      input.encounterId
        ? eq(diagnosticReport.encounterId, input.encounterId)
        : undefined,
      input.requestId
        ? eq(diagnosticReport.requestId, input.requestId)
        : undefined,
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(diagnosticReport.issuedAt)
        : desc(diagnosticReport.issuedAt);

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(diagnosticReport)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(diagnosticReport).where(where),
    ]);

    const result = {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_READ, {
      entityType: "diagnostic_report",
      entityId: input.requestId ?? auditEncounterId,
      patientId: auditPatientId,
      encounterId: auditEncounterId,
    });

    return result;
  });

export interface ServiceRequestsRouter extends Record<string, AnyRouter> {
  create: typeof createServiceRequestProcedure;
  createReport: typeof createDiagnosticReportProcedure;
  delete: typeof deleteServiceRequestProcedure;
  deleteReport: typeof deleteDiagnosticReportProcedure;
  get: typeof getServiceRequestProcedure;
  getReport: typeof getDiagnosticReportProcedure;
  list: typeof listServiceRequestsProcedure;
  listReports: typeof listReportsProcedure;
}

export const serviceRequestsRouter: ServiceRequestsRouter = {
  create: createServiceRequestProcedure,
  createReport: createDiagnosticReportProcedure,
  delete: deleteServiceRequestProcedure,
  deleteReport: deleteDiagnosticReportProcedure,
  get: getServiceRequestProcedure,
  getReport: getDiagnosticReportProcedure,
  list: listServiceRequestsProcedure,
  listReports: listReportsProcedure,
};
