import {
  clinicalDocument,
  clinicalDocumentVersion,
  documentSection,
  encounter,
  observation,
  patient,
  practitioner,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  NO_PRACTITIONER_SCOPE_MESSAGE,
  patientOfPractitionerCondition,
} from "../clinical/my-patients";
import { patientFullName } from "../clinical/patient-name";
import {
  canPhysicallyDelete,
  DOCUMENT_STATUS,
  documentStatusSchema,
  requireCorrectable,
  requireSignable,
  requireVoidable,
} from "../clinical-document-policy";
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

const sectionSchema = z.object({
  id: z.string(),
  documentVersionId: z.string(),
  sectionCode: z.string(),
  sectionOrder: z.number(),
  sectionPayloadJson: z.record(z.string(), z.any()),
});

const documentVersionSchema = z.object({
  id: z.string(),
  authorPractitionerId: z.string(),
  authorUserId: z.string(),
  correctionReason: z.string().nullable(),
  createdAt: z.date(),
  documentId: z.string(),
  hashSha256: z.string(),
  isCurrent: z.boolean(),
  payloadJson: z.record(z.string(), z.any()),
  signedAt: z.date().nullable(),
  signedByUserId: z.string().nullable(),
  signedIpHash: z.string().nullable(),
  signedUserAgent: z.string().nullable(),
  signatureHashSha256: z.string().nullable(),
  signatureMetadataJson: z.record(z.string(), z.any()).nullable(),
  supersedesVersionId: z.string().nullable(),
  textRendered: z.string().nullable(),
  versionNo: z.number(),
});

const documentSchema = z.object({
  createdAt: z.date(),
  createdBy: z.string(),
  currentVersionId: z.string().nullable(),
  documentType: z.string(),
  encounterId: z.string(),
  id: z.string(),
  patientId: z.string(),
  status: documentStatusSchema,
  voidedAt: z.date().nullable(),
  voidedByUserId: z.string().nullable(),
  voidReason: z.string().nullable(),
});

const documentWithVersionSchema = z.object({
  document: documentSchema,
  sections: z.array(sectionSchema),
  version: documentVersionSchema.nullable(),
});

const createDocumentSchema = z.object({
  authorPractitionerId: nonEmptyStringSchema,
  documentType: nonEmptyStringSchema,
  encounterId: nonEmptyStringSchema,
  patientId: nonEmptyStringSchema,
  payloadJson: z.record(z.string(), z.any()),
  sections: z.array(
    z.object({
      sectionCode: nonEmptyStringSchema,
      sectionOrder: z.number().int(),
      sectionPayloadJson: z.record(z.string(), z.any()),
    })
  ),
  textRendered: optionalNullableStringSchema,
});

const getDocumentSchema = z.object({
  id: nonEmptyStringSchema,
});

const listDocumentsSchema = z.object({
  documentType: z.string().min(1).optional(),
  encounterId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  patientId: z.string().min(1).optional(),
  sortBy: z.enum(["createdAt"]).default("createdAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
  status: documentStatusSchema.optional(),
});

const signDocumentSchema = z.object({
  id: nonEmptyStringSchema,
});

const correctDocumentSchema = z.object({
  authorPractitionerId: nonEmptyStringSchema,
  correctionReason: nonEmptyStringSchema,
  id: nonEmptyStringSchema,
  payloadJson: z.record(z.string(), z.any()),
  sections: z.array(
    z.object({
      sectionCode: nonEmptyStringSchema,
      sectionOrder: z.number().int(),
      sectionPayloadJson: z.record(z.string(), z.any()),
    })
  ),
  textRendered: optionalNullableStringSchema,
});

/**
 * La fila de la lista lleva **a quien**.
 *
 * Sin el nombre, la lista obliga a abrir una por una para saber de quien es
 * cada cosa — y en la pantalla salia el identificador crudo, que no dice nada
 * a quien lo lee. En el detalle no hace falta: ya se llego desde el paciente.
 */
const documentListRowSchema = documentSchema.extend({
  patientName: z.string().nullable(),
});

const listDocumentsResponseSchema = z.object({
  documents: z.array(documentListRowSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

async function computeSha256(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

const createDocumentProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_DOCUMENTS_WRITE
)
  .input(createDocumentSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_DOCUMENTS_WRITE,
      (input) => (input as z.infer<typeof createDocumentSchema>).encounterId
    )
  )
  .output(documentSchema)
  .handler(async ({ context, input }) => {
    const { sections, ...documentInput } = input;

    const [foundEncounter] = await context.db
      .select({ patientId: encounter.patientId })
      .from(encounter)
      .where(eq(encounter.id, documentInput.encounterId))
      .limit(1);

    if (!foundEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    if (foundEncounter.patientId !== documentInput.patientId) {
      throw new ORPCError("BAD_REQUEST", {
        message: "patientId does not match encounter.",
      });
    }

    const userId = context.session.user.id;
    const payloadString = JSON.stringify(documentInput.payloadJson);
    const hash = await computeSha256(payloadString);

    const created = await context.db.transaction(async (tx) => {
      const [doc] = await tx
        .insert(clinicalDocument)
        .values({
          id: crypto.randomUUID(),
          patientId: documentInput.patientId,
          encounterId: documentInput.encounterId,
          documentType: documentInput.documentType,
          status: DOCUMENT_STATUS.DRAFT,
          currentVersionId: null,
          createdBy: userId,
        })
        .returning();

      if (!doc) {
        throwCreateError("clinical document");
      }

      const [version] = await tx
        .insert(clinicalDocumentVersion)
        .values({
          id: crypto.randomUUID(),
          documentId: doc.id,
          versionNo: 1,
          authorPractitionerId: documentInput.authorPractitionerId,
          authorUserId: userId,
          payloadJson: documentInput.payloadJson,
          textRendered: documentInput.textRendered ?? null,
          hashSha256: hash,
          isCurrent: true,
        })
        .returning();

      if (!version) {
        throwCreateError("document version");
      }

      if (sections.length > 0) {
        await tx.insert(documentSection).values(
          sections.map((section) => ({
            id: crypto.randomUUID(),
            ...section,
            documentVersionId: version.id,
          }))
        );
      }

      const [updatedDoc] = await tx
        .update(clinicalDocument)
        .set({ currentVersionId: version.id })
        .where(eq(clinicalDocument.id, doc.id))
        .returning();

      return updatedDoc ?? throwCreateError("clinical document");
    });

    return created;
  });

const getDocumentProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_DOCUMENTS_READ
)
  .input(getDocumentSchema)
  .output(documentWithVersionSchema)
  .handler(async ({ context, input }) => {
    const [doc] = await context.db
      .select()
      .from(clinicalDocument)
      .where(eq(clinicalDocument.id, input.id))
      .limit(1);

    if (!doc) {
      throw new ORPCError("NOT_FOUND", {
        message: "Clinical document not found.",
      });
    }

    await requireEncounterAccess(context, doc.encounterId, "read");

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_DOCUMENTS_READ, {
      entityType: "clinical_document",
      entityId: doc.id,
      patientId: doc.patientId,
      encounterId: doc.encounterId,
    });

    let version: z.infer<typeof documentVersionSchema> | null = null;
    let sections: z.infer<typeof sectionSchema>[] = [];

    if (doc.currentVersionId) {
      const [v] = await context.db
        .select()
        .from(clinicalDocumentVersion)
        .where(eq(clinicalDocumentVersion.id, doc.currentVersionId))
        .limit(1);

      if (v) {
        version = v;
        sections = await context.db
          .select()
          .from(documentSection)
          .where(eq(documentSection.documentVersionId, v.id))
          .orderBy(asc(documentSection.sectionOrder));
      }
    }

    return { document: doc, version, sections };
  });

const listDocumentsProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_DOCUMENTS_READ
)
  .input(listDocumentsSchema)
  .output(listDocumentsResponseSchema)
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
        ? eq(clinicalDocument.patientId, input.patientId)
        : undefined,
      input.encounterId
        ? eq(clinicalDocument.encounterId, input.encounterId)
        : undefined,
      input.status ? eq(clinicalDocument.status, input.status) : undefined,
      input.documentType
        ? eq(clinicalDocument.documentType, input.documentType)
        : undefined,
      unfiltered && actor.practitionerId
        ? patientOfPractitionerCondition(
            context.db,
            actor.practitionerId,
            clinicalDocument.patientId
          )
        : undefined,
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(clinicalDocument.createdAt)
        : desc(clinicalDocument.createdAt);

    const [documentRows, totalRows] = await Promise.all([
      context.db
        .select({
          firstName: patient.firstName,
          lastName1: patient.lastName1,
          lastName2: patient.lastName2,
          middleName: patient.middleName,
          row: clinicalDocument,
        })
        .from(clinicalDocument)
        .leftJoin(patient, eq(patient.id, clinicalDocument.patientId))
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(clinicalDocument).where(where),
    ]);

    const documents = documentRows.map((entry) => ({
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
      documents,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_DOCUMENTS_READ, {
      entityType: "clinical_document",
      entityId: input.encounterId ?? input.patientId ?? null,
      patientId: input.patientId ?? null,
      encounterId: input.encounterId ?? null,
    });

    return result;
  });

const signDocumentProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_DOCUMENTS_SIGN
)
  .input(signDocumentSchema)
  .output(documentVersionSchema)
  .handler(async ({ context, input }) => {
    const [doc] = await context.db
      .select()
      .from(clinicalDocument)
      .where(eq(clinicalDocument.id, input.id))
      .limit(1);

    if (!doc) {
      throw new ORPCError("NOT_FOUND", {
        message: "Clinical document not found.",
      });
    }

    await requireEncounterAccess(context, doc.encounterId, "sign");
    requireSignable(doc.status);

    if (!doc.currentVersionId) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Document has no version to sign.",
      });
    }

    const currentVersionId = doc.currentVersionId;

    const [currentVersion] = await context.db
      .select()
      .from(clinicalDocumentVersion)
      .where(
        and(
          eq(clinicalDocumentVersion.id, currentVersionId),
          eq(clinicalDocumentVersion.isCurrent, true)
        )
      )
      .limit(1);

    if (!currentVersion) {
      throw new ORPCError("NOT_FOUND", {
        message: "Current document version not found.",
      });
    }

    const payloadString = JSON.stringify(currentVersion.payloadJson);
    const computedHash = await computeSha256(payloadString);
    if (computedHash !== currentVersion.hashSha256) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Document hash mismatch. Cannot sign.",
      });
    }

    const signedAt = new Date();
    const signatureMetadataJson = {
      documentId: doc.id,
      hashSha256: currentVersion.hashSha256,
      signedAt: signedAt.toISOString(),
      signedByUserId: context.session.user.id,
      versionId: currentVersion.id,
      versionNo: currentVersion.versionNo,
    };
    const signaturePayload = JSON.stringify(signatureMetadataJson);
    const signatureHash = await computeSha256(signaturePayload);

    const signed = await context.db.transaction(async (tx) => {
      const [version] = await tx
        .update(clinicalDocumentVersion)
        .set({
          signedByUserId: context.session.user.id,
          signedAt,
          signedIpHash: context.actor?.hashedIp ?? null,
          signedUserAgent: context.headers.get("user-agent") ?? null,
          signatureHashSha256: signatureHash,
          signatureMetadataJson,
        })
        .where(
          and(
            eq(clinicalDocumentVersion.id, currentVersionId),
            eq(clinicalDocumentVersion.isCurrent, true)
          )
        )
        .returning();

      if (!version) {
        throw new ORPCError("INTERNAL_SERVER_ERROR", {
          message: "Failed to sign document.",
        });
      }

      await tx
        .update(clinicalDocument)
        .set({ status: DOCUMENT_STATUS.SIGNED })
        .where(eq(clinicalDocument.id, doc.id));

      return version;
    });

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_DOCUMENTS_SIGN, {
      entityType: "clinical_document",
      entityId: doc.id,
      patientId: doc.patientId,
      encounterId: doc.encounterId,
    });

    return signed;
  });

const correctDocumentProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_DOCUMENTS_WRITE
)
  .input(correctDocumentSchema)
  .output(documentVersionSchema)
  .handler(async ({ context, input }) => {
    const [doc] = await context.db
      .select()
      .from(clinicalDocument)
      .where(eq(clinicalDocument.id, input.id))
      .limit(1);

    if (!doc) {
      throw new ORPCError("NOT_FOUND", {
        message: "Clinical document not found.",
      });
    }

    await requireEncounterAccess(context, doc.encounterId, "write");
    requireCorrectable(doc.status);

    if (!doc.currentVersionId) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Document has no version to correct.",
      });
    }

    const [currentVersion] = await context.db
      .select()
      .from(clinicalDocumentVersion)
      .where(
        and(
          eq(clinicalDocumentVersion.id, doc.currentVersionId),
          eq(clinicalDocumentVersion.isCurrent, true)
        )
      )
      .limit(1);

    if (!currentVersion) {
      throw new ORPCError("NOT_FOUND", {
        message: "Current document version not found.",
      });
    }

    const userId = context.session.user.id;
    const payloadString = JSON.stringify(input.payloadJson);
    const hash = await computeSha256(payloadString);

    const created = await context.db.transaction(async (tx) => {
      await tx
        .update(clinicalDocumentVersion)
        .set({ isCurrent: false })
        .where(eq(clinicalDocumentVersion.id, currentVersion.id));

      const [newVersion] = await tx
        .insert(clinicalDocumentVersion)
        .values({
          id: crypto.randomUUID(),
          documentId: doc.id,
          versionNo: currentVersion.versionNo + 1,
          supersedesVersionId: currentVersion.id,
          authorPractitionerId: input.authorPractitionerId,
          authorUserId: userId,
          payloadJson: input.payloadJson,
          textRendered: input.textRendered ?? null,
          hashSha256: hash,
          correctionReason: input.correctionReason,
          isCurrent: true,
        })
        .returning();

      if (!newVersion) {
        throwCreateError("document version");
      }

      if (input.sections.length > 0) {
        await tx.insert(documentSection).values(
          input.sections.map((section) => ({
            id: crypto.randomUUID(),
            ...section,
            documentVersionId: newVersion.id,
          }))
        );
      }

      await tx
        .update(clinicalDocument)
        .set({
          currentVersionId: newVersion.id,
          status: DOCUMENT_STATUS.CORRECTED,
        })
        .where(eq(clinicalDocument.id, doc.id));

      return newVersion;
    });

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_DOCUMENTS_WRITE, {
      entityType: "clinical_document",
      entityId: doc.id,
      patientId: doc.patientId,
      encounterId: doc.encounterId,
    });

    return created;
  });

const deleteDocumentSchema = z.object({
  id: nonEmptyStringSchema,
});

const deleteDocumentProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_DOCUMENTS_WRITE
)
  .input(deleteDocumentSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [doc] = await context.db
      .select()
      .from(clinicalDocument)
      .where(eq(clinicalDocument.id, input.id))
      .limit(1);

    if (!doc) {
      throw new ORPCError("NOT_FOUND", {
        message: "Clinical document not found.",
      });
    }

    await requireEncounterAccess(context, doc.encounterId, "write");

    if (!canPhysicallyDelete(doc.status)) {
      throw new ORPCError("BAD_REQUEST", {
        message: `Cannot physically delete document with status ${doc.status}. Use void instead.`,
      });
    }

    await context.db.transaction(async (tx) => {
      const versions = await tx
        .select({ id: clinicalDocumentVersion.id })
        .from(clinicalDocumentVersion)
        .where(eq(clinicalDocumentVersion.documentId, input.id));
      const versionIds = versions.map((v) => v.id);

      if (versionIds.length > 0) {
        await tx
          .delete(documentSection)
          .where(inArray(documentSection.documentVersionId, versionIds));
      }

      await tx
        .delete(clinicalDocumentVersion)
        .where(eq(clinicalDocumentVersion.documentId, input.id));

      await tx
        .delete(clinicalDocument)
        .where(eq(clinicalDocument.id, input.id));
    });

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_DOCUMENTS_WRITE, {
      entityType: "clinical_document",
      entityId: doc.id,
      patientId: doc.patientId,
      encounterId: doc.encounterId,
    });

    return true;
  });

const listVersionsSchema = z.object({
  id: nonEmptyStringSchema,
});

const listVersionsProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_DOCUMENTS_READ
)
  .input(listVersionsSchema)
  .output(z.array(documentVersionSchema))
  .handler(async ({ context, input }) => {
    const [doc] = await context.db
      .select()
      .from(clinicalDocument)
      .where(eq(clinicalDocument.id, input.id))
      .limit(1);

    if (!doc) {
      throw new ORPCError("NOT_FOUND", {
        message: "Clinical document not found.",
      });
    }

    await requireEncounterAccess(context, doc.encounterId, "read");

    const versions = await context.db
      .select()
      .from(clinicalDocumentVersion)
      .where(eq(clinicalDocumentVersion.documentId, input.id))
      .orderBy(asc(clinicalDocumentVersion.versionNo));

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_DOCUMENTS_READ, {
      entityType: "clinical_document_version",
      entityId: doc.id,
      patientId: doc.patientId,
      encounterId: doc.encounterId,
    });

    return versions;
  });

const voidDocumentSchema = z.object({
  id: nonEmptyStringSchema,
  voidReason: nonEmptyStringSchema,
});

const voidDocumentProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_DOCUMENTS_WRITE
)
  .input(voidDocumentSchema)
  .output(documentSchema)
  .handler(async ({ context, input }) => {
    const [doc] = await context.db
      .select()
      .from(clinicalDocument)
      .where(eq(clinicalDocument.id, input.id))
      .limit(1);

    if (!doc) {
      throw new ORPCError("NOT_FOUND", {
        message: "Clinical document not found.",
      });
    }

    await requireEncounterAccess(context, doc.encounterId, "write");
    requireVoidable(doc.status);

    const userId = context.session.user.id;
    const [updated] = await context.db
      .update(clinicalDocument)
      .set({
        status: DOCUMENT_STATUS.VOIDED,
        voidedAt: new Date(),
        voidedByUserId: userId,
        voidReason: input.voidReason,
      })
      .where(eq(clinicalDocument.id, input.id))
      .returning();

    if (!updated) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to void document.",
      });
    }

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_DOCUMENTS_WRITE, {
      entityType: "clinical_document",
      entityId: doc.id,
      patientId: doc.patientId,
      encounterId: doc.encounterId,
    });

    return updated;
  });

/**
 * Cronologia de notas de un episodio, con su contenido.
 *
 * El listado devolvia solo la cabecera del documento —tipo, estado, fecha— asi
 * que la pestaña de evolucion enseñaba una tabla sin una sola palabra de lo que
 * el clinico escribio, y para leer la nota habia que salirse del modulo. Aqui
 * viajan las secciones, el autor y las constantes vitales de cada nota.
 *
 * Las constantes se toman de las observaciones que **referencian esa version**
 * del documento, no de las que caen cerca en el tiempo: adivinar por proximidad
 * acabaria atribuyendo a una nota los signos vitales de otra.
 */
/** Convierte un valor suelto de la carga en texto legible. */
function valueToText(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  if (Array.isArray(value)) {
    return value.map(valueToText).filter(Boolean).join(" · ");
  }
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>)
      .map(valueToText)
      .filter(Boolean)
      .join(" · ");
  }
  return String(value);
}

/**
 * Texto de una seccion.
 *
 * Las secciones guardan un objeto libre. Las notas escritas desde la aplicacion
 * usan `text`; las que vienen del guion de datos traen su propia forma
 * (`reasonForVisit`, `diagnoses`…). Antes se volcaba el JSON tal cual, asi que
 * la evolucion mostraba llaves y comillas donde debia leerse una frase.
 *
 * Se recorren los valores en vez de traducir cada forma conocida: una forma
 * nueva sigue leyendose, en lugar de aparecer como JSON el dia que alguien
 * añada un campo.
 */
function sectionText(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    return valueToText(payload);
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.text === "string") {
    return record.text;
  }
  return Object.values(record).map(valueToText).filter(Boolean).join(". ");
}

const timelineProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_DOCUMENTS_READ
)
  .input(
    z.object({
      encounterId: nonEmptyStringSchema,
      limit: z.number().int().min(1).max(100).default(50),
    })
  )
  .output(
    z.object({
      entries: z.array(
        z.object({
          authorName: z.string().nullable(),
          createdAt: z.date(),
          documentType: z.string(),
          id: z.string(),
          sections: z.array(z.object({ code: z.string(), text: z.string() })),
          signedAt: z.date().nullable(),
          status: z.string(),
          versionNo: z.number().nullable(),
          vitals: z.array(
            z.object({
              code: z.string(),
              label: z.string(),
              unit: z.string().nullable(),
              value: z.string(),
            })
          ),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "read");

    const rows = await context.db
      .select({
        authorName: practitioner.fullName,
        createdAt: clinicalDocument.createdAt,
        documentType: clinicalDocument.documentType,
        id: clinicalDocument.id,
        signedAt: clinicalDocumentVersion.signedAt,
        status: clinicalDocument.status,
        versionId: clinicalDocumentVersion.id,
        versionNo: clinicalDocumentVersion.versionNo,
      })
      .from(clinicalDocument)
      .leftJoin(
        clinicalDocumentVersion,
        and(
          eq(clinicalDocumentVersion.documentId, clinicalDocument.id),
          eq(clinicalDocumentVersion.isCurrent, true)
        )
      )
      .leftJoin(
        practitioner,
        eq(clinicalDocumentVersion.authorPractitionerId, practitioner.id)
      )
      .where(eq(clinicalDocument.encounterId, input.encounterId))
      .orderBy(desc(clinicalDocument.createdAt))
      .limit(input.limit);

    const versionIds = rows
      .map((row) => row.versionId)
      .filter((id): id is string => id !== null);

    const [sections, observations] = await Promise.all([
      versionIds.length > 0
        ? context.db
            .select()
            .from(documentSection)
            .where(inArray(documentSection.documentVersionId, versionIds))
            .orderBy(asc(documentSection.sectionOrder))
        : [],
      versionIds.length > 0
        ? context.db
            .select()
            .from(observation)
            .where(inArray(observation.documentVersionId, versionIds))
        : [],
    ]);

    return {
      entries: rows.map((row) => ({
        authorName: row.authorName,
        createdAt: row.createdAt,
        documentType: row.documentType,
        id: row.id,
        sections: sections
          .filter((section) => section.documentVersionId === row.versionId)
          .map((section) => ({
            code: section.sectionCode,
            text: sectionText(section.sectionPayloadJson),
          })),
        signedAt: row.signedAt,
        status: row.status,
        versionNo: row.versionNo,
        vitals: observations
          .filter((item) => item.documentVersionId === row.versionId)
          .map((item) => ({
            code: item.code ?? item.observationType,
            label: item.code ?? item.observationType,
            unit: item.valueUnit,
            value: item.valueText ?? String(item.valueNum ?? ""),
          })),
      })),
    };
  });

export interface ClinicalDocumentsRouter extends Record<string, AnyRouter> {
  correct: typeof correctDocumentProcedure;
  create: typeof createDocumentProcedure;
  delete: typeof deleteDocumentProcedure;
  get: typeof getDocumentProcedure;
  list: typeof listDocumentsProcedure;
  listVersions: typeof listVersionsProcedure;
  sign: typeof signDocumentProcedure;
  timeline: typeof timelineProcedure;
  void: typeof voidDocumentProcedure;
}

export const clinicalDocumentsRouter: ClinicalDocumentsRouter = {
  correct: correctDocumentProcedure,
  create: createDocumentProcedure,
  delete: deleteDocumentProcedure,
  get: getDocumentProcedure,
  list: listDocumentsProcedure,
  timeline: timelineProcedure,
  listVersions: listVersionsProcedure,
  sign: signDocumentProcedure,
  void: voidDocumentProcedure,
};
