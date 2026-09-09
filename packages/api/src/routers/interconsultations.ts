import {
  encounter,
  interconsultation,
  patient,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq, exists, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  NO_PRACTITIONER_SCOPE_MESSAGE,
  patientOfPractitionerCondition,
} from "../clinical/my-patients";
import { patientFullName } from "../clinical/patient-name";
import { describeTransition } from "../clinical/record-revision";
import { recordAuthorizationSuccess } from "../security/audit";
import {
  requireActor,
  requireEncounterAccess,
  requireEncounterListScope,
  requirePatientAccess,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  encounterScopedProcedure,
  permissionProcedure,
} from "../security/procedures";
import {
  enqueueRevisionWrite,
  recordCorrectionRevision,
} from "../services/record-revisions";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();

const interconsultationSchema = z.object({
  encounterId: z.string(),
  id: z.string(),
  reasonText: z.string(),
  requestedAt: z.date(),
  requestedBy: z.string(),
  requestedSpecialty: z.string(),
  responseDocumentId: z.string().nullable(),
  status: z.string(),
});

const createInterconsultationSchema = z.object({
  encounterId: nonEmptyStringSchema,
  reasonText: nonEmptyStringSchema,
  requestedAt: z.coerce.date(),
  requestedBy: nonEmptyStringSchema,
  requestedSpecialty: nonEmptyStringSchema,
  status: nonEmptyStringSchema.default("requested"),
});

const listInterconsultationsSchema = z.object({
  encounterId: z.string().min(1).optional(),
  patientId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  sortBy: z.enum(["requestedAt"]).default("requestedAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
  status: z.string().min(1).optional(),
});

const respondInterconsultationSchema = z.object({
  id: nonEmptyStringSchema,
  responseDocumentId: optionalNullableStringSchema,
  status: nonEmptyStringSchema,
});

/**
 * La fila de la lista lleva **a quien**.
 *
 * Sin el nombre, la lista obliga a abrir una por una para saber de quien es
 * cada cosa — y en la pantalla salia el identificador crudo, que no dice nada
 * a quien lo lee. En el detalle no hace falta: ya se llego desde el paciente.
 */
const interconsultationListRowSchema = interconsultationSchema.extend({
  patientName: z.string().nullable(),
});

const listResponseSchema = z.object({
  items: z.array(interconsultationListRowSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

const createInterconsultationProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(createInterconsultationSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_WRITE,
      (input) =>
        (input as z.infer<typeof createInterconsultationSchema>).encounterId
    )
  )
  .output(interconsultationSchema)
  .handler(async ({ context, input }) => {
    const [created] = await context.db
      .insert(interconsultation)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    return created ?? throwCreateError("interconsultation");
  });

const listInterconsultationsProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(listInterconsultationsSchema)
  .output(listResponseSchema)
  .handler(async ({ context, input }) => {
    /*
      Sin paciente ni atencion, la lista es la de **sus pacientes**.

      Antes esa combinacion contestaba «Provide encounterId» y la pantalla se
      quedaba en blanco, aunque es el caso normal: quien entra por el menu no
      viene de ningun paciente. Ver `clinical/my-patients.ts`.
    */
    const actor = await requireActor(context);
    const unfiltered = !(input.patientId || input.encounterId);

    if (input.patientId) {
      await requirePatientAccess(context, input.patientId, "read");
    } else if (unfiltered) {
      if (!actor.practitionerId) {
        throw new ORPCError("BAD_REQUEST", {
          message: NO_PRACTITIONER_SCOPE_MESSAGE,
        });
      }
    } else {
      await requireEncounterListScope(context, input.encounterId, "read");
    }

    const patientEncounterIds = input.patientId
      ? (
          await context.db
            .select({ id: encounter.id })
            .from(encounter)
            .where(eq(encounter.patientId, input.patientId))
        ).map((row) => row.id)
      : null;

    if (patientEncounterIds?.length === 0) {
      return { items: [], limit: input.limit, offset: input.offset, total: 0 };
    }

    const filters = [
      input.encounterId
        ? eq(interconsultation.encounterId, input.encounterId)
        : undefined,
      patientEncounterIds
        ? inArray(interconsultation.encounterId, patientEncounterIds)
        : undefined,
      input.status ? eq(interconsultation.status, input.status) : undefined,
      /*
        La interconsulta cuelga de la atencion, no del paciente, asi que el
        alcance se aplica un salto mas alla: la atencion tiene que ser de un
        paciente suyo.
      */
      unfiltered && actor.practitionerId
        ? exists(
            context.db
              .select({ id: encounter.id })
              .from(encounter)
              .where(
                and(
                  eq(encounter.id, interconsultation.encounterId),
                  patientOfPractitionerCondition(
                    context.db,
                    actor.practitionerId,
                    encounter.patientId
                  )
                )
              )
          )
        : undefined,
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(interconsultation.requestedAt)
        : desc(interconsultation.requestedAt);

    const [itemRows, totalRows] = await Promise.all([
      context.db
        .select({
          firstName: patient.firstName,
          lastName1: patient.lastName1,
          lastName2: patient.lastName2,
          middleName: patient.middleName,
          row: interconsultation,
        })
        .from(interconsultation)
        /* El paciente cuelga de la atencion, no de la interconsulta. */
        .leftJoin(encounter, eq(encounter.id, interconsultation.encounterId))
        .leftJoin(patient, eq(patient.id, encounter.patientId))
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db
        .select({ value: count() })
        .from(interconsultation)
        .where(where),
    ]);

    const items = itemRows.map((entry) => ({
      ...entry.row,
      patientName: entry.firstName
        ? patientFullName({
            firstName: entry.firstName,
            lastName1: entry.lastName1 ?? "",
            lastName2: entry.lastName2,
            middleName: entry.middleName,
          })
        : null,
    }));

    const result = {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_READ, {
      entityType: "interconsultation",
      entityId: input.encounterId ?? null,
      encounterId: input.encounterId ?? null,
      patientId: input.patientId ?? null,
    });

    return result;
  });

const respondInterconsultationProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(respondInterconsultationSchema)
  .output(interconsultationSchema)
  .handler(async ({ context, input }) => {
    const { id, ...data } = input;

    const [existing] = await context.db
      .select()
      .from(interconsultation)
      .where(eq(interconsultation.id, id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Interconsultation not found.",
      });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    // La interconsulta no guarda el paciente; la revision lo exige.
    const [owner] = await context.db
      .select({ patientId: encounter.patientId })
      .from(encounter)
      .where(eq(encounter.id, existing.encounterId))
      .limit(1);
    if (!owner) {
      throw new ORPCError("NOT_FOUND", { message: "Episodio no encontrado." });
    }

    // La transicion queda encadenada como el resto de la historia (R—07), en la
    // misma transaccion que la escribe. El motivo lo redacta el sistema: esto es
    // avanzar un flujo, no corregir un dato, y pedir una justificacion que no
    // existe solo produciria texto vacio.
    const updated = await enqueueRevisionWrite(() =>
      context.db.transaction(async (tx) => {
        const [row] = await tx
          .update(interconsultation)
          .set(data)
          .where(eq(interconsultation.id, id))
          .returning();
        if (!row) {
          return null;
        }
        await recordCorrectionRevision(tx, {
          author: {
            practitionerId: context.actor?.practitionerId ?? null,
            userId: context.session.user.id,
          },
          before: {
            responseDocumentId: existing.responseDocumentId,
            status: existing.status,
          },
          changeReason: describeTransition(existing.status, row.status),
          payload: {
            responseDocumentId: row.responseDocumentId,
            status: row.status,
          },
          target: {
            encounterId: row.encounterId,
            entityId: row.id,
            entityType: "interconsultation",
            patientId: owner.patientId,
          },
        });
        return row;
      })
    );

    if (!updated) {
      throw new ORPCError("NOT_FOUND", {
        message: "Interconsultation not found.",
      });
    }

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_WRITE, {
      entityType: "interconsultation",
      entityId: updated.id,
      encounterId: updated.encounterId,
    });

    return updated;
  });

const getByIdSchema = z.object({
  id: nonEmptyStringSchema,
});

const getInterconsultationProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(getByIdSchema)
  .output(interconsultationSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(interconsultation)
      .where(eq(interconsultation.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Interconsultation not found.",
      });
    }

    await requireEncounterAccess(context, found.encounterId, "read");

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_READ, {
      entityType: "interconsultation",
      entityId: found.id,
      encounterId: found.encounterId,
    });

    return found;
  });

const deleteInterconsultationProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(getByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(interconsultation)
      .where(eq(interconsultation.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Interconsultation not found.",
      });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    await context.db
      .delete(interconsultation)
      .where(eq(interconsultation.id, input.id));

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_WRITE, {
      entityType: "interconsultation",
      entityId: existing.id,
      encounterId: existing.encounterId,
    });

    return true;
  });

export interface InterconsultationsRouter extends Record<string, AnyRouter> {
  create: typeof createInterconsultationProcedure;
  delete: typeof deleteInterconsultationProcedure;
  get: typeof getInterconsultationProcedure;
  list: typeof listInterconsultationsProcedure;
  respond: typeof respondInterconsultationProcedure;
}

export const interconsultationsRouter: InterconsultationsRouter = {
  create: createInterconsultationProcedure,
  delete: deleteInterconsultationProcedure,
  get: getInterconsultationProcedure,
  list: listInterconsultationsProcedure,
  respond: respondInterconsultationProcedure,
};
