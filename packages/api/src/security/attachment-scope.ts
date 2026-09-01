import {
  attachmentLink,
  clinicalDocument,
  serviceRequest,
} from "@ibt-his-platform/db/schema/clinical";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";

import type { Context } from "../context";
import type { AuthorizationSuccessScope } from "./audit";
import {
  type AccessAction,
  requireEncounterAccess,
  requirePatientAccess,
} from "./authorize";

/** Normalizes camelCase entity types from the UI to snake_case. */
export function normalizeAttachmentEntityType(entityType: string): string {
  return entityType.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
}

export async function enforceAttachmentEntityAccess(
  context: Context,
  linkedEntityType: string,
  linkedEntityId: string,
  action: AccessAction
): Promise<void> {
  const type = normalizeAttachmentEntityType(linkedEntityType);

  switch (type) {
    case "patient":
      await requirePatientAccess(context, linkedEntityId, action);
      return;
    case "encounter":
      await requireEncounterAccess(context, linkedEntityId, action);
      return;
    case "clinical_document": {
      const [doc] = await context.db
        .select({ encounterId: clinicalDocument.encounterId })
        .from(clinicalDocument)
        .where(eq(clinicalDocument.id, linkedEntityId))
        .limit(1);

      if (!doc) {
        throw new ORPCError("NOT_FOUND", {
          message: "Clinical document not found.",
        });
      }

      await requireEncounterAccess(context, doc.encounterId, action);
      return;
    }
    case "service_request": {
      const [request] = await context.db
        .select({ encounterId: serviceRequest.encounterId })
        .from(serviceRequest)
        .where(eq(serviceRequest.id, linkedEntityId))
        .limit(1);

      if (!request) {
        throw new ORPCError("NOT_FOUND", {
          message: "Service request not found.",
        });
      }

      await requireEncounterAccess(context, request.encounterId, action);
      return;
    }
    case "practitioner":
    case "organization":
      // Non-PHI anchors; catalog permission at procedure level is sufficient.
      return;
    default:
      throw new ORPCError("BAD_REQUEST", {
        message: "Unsupported linked entity type.",
      });
  }
}

export async function resolveAttachmentAuditScope(
  context: Context,
  linkedEntityType: string,
  linkedEntityId: string
): Promise<AuthorizationSuccessScope> {
  const type = normalizeAttachmentEntityType(linkedEntityType);

  switch (type) {
    case "patient":
      return {
        entityType: "patient",
        entityId: linkedEntityId,
        patientId: linkedEntityId,
      };
    case "encounter":
      return {
        entityType: "encounter",
        entityId: linkedEntityId,
        encounterId: linkedEntityId,
      };
    case "clinical_document": {
      const [doc] = await context.db
        .select({
          encounterId: clinicalDocument.encounterId,
          patientId: clinicalDocument.patientId,
        })
        .from(clinicalDocument)
        .where(eq(clinicalDocument.id, linkedEntityId))
        .limit(1);

      return {
        entityType: "clinical_document",
        entityId: linkedEntityId,
        encounterId: doc?.encounterId ?? null,
        patientId: doc?.patientId ?? null,
      };
    }
    case "service_request": {
      const [request] = await context.db
        .select({ encounterId: serviceRequest.encounterId })
        .from(serviceRequest)
        .where(eq(serviceRequest.id, linkedEntityId))
        .limit(1);

      return {
        entityType: "service_request",
        entityId: linkedEntityId,
        encounterId: request?.encounterId ?? null,
      };
    }
    case "practitioner":
      return {
        entityType: "practitioner",
        entityId: linkedEntityId,
      };
    case "organization":
      return {
        entityType: "organization",
        entityId: linkedEntityId,
      };
    default:
      return {
        entityType: type,
        entityId: linkedEntityId,
      };
  }
}

export async function enforceBinaryObjectAccess(
  context: Context,
  binaryId: string,
  action: AccessAction
): Promise<void> {
  const links = await context.db
    .select({
      linkedEntityId: attachmentLink.linkedEntityId,
      linkedEntityType: attachmentLink.linkedEntityType,
    })
    .from(attachmentLink)
    .where(eq(attachmentLink.binaryId, binaryId));

  if (links.length === 0) {
    if (action === "write") {
      return;
    }
    throw new ORPCError("NOT_FOUND", { message: "Binary object not found." });
  }

  for (const link of links) {
    await enforceAttachmentEntityAccess(
      context,
      link.linkedEntityType,
      link.linkedEntityId,
      action
    );
  }
}
