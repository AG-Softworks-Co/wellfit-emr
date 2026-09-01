import { ORPCError } from "@orpc/server";
import { z } from "zod";

export const DOCUMENT_STATUS = {
  ARCHIVED: "archived",
  CORRECTED: "corrected",
  DRAFT: "draft",
  SIGNED: "signed",
  VOIDED: "voided",
} as const;

export type DocumentStatus =
  (typeof DOCUMENT_STATUS)[keyof typeof DOCUMENT_STATUS];

export const documentStatusSchema = z.enum([
  DOCUMENT_STATUS.DRAFT,
  DOCUMENT_STATUS.SIGNED,
  DOCUMENT_STATUS.CORRECTED,
  DOCUMENT_STATUS.VOIDED,
  DOCUMENT_STATUS.ARCHIVED,
]);

const TRANSITIONS: Record<DocumentStatus, DocumentStatus[]> = {
  [DOCUMENT_STATUS.DRAFT]: [DOCUMENT_STATUS.SIGNED, DOCUMENT_STATUS.VOIDED],
  [DOCUMENT_STATUS.SIGNED]: [
    DOCUMENT_STATUS.CORRECTED,
    DOCUMENT_STATUS.VOIDED,
    DOCUMENT_STATUS.ARCHIVED,
  ],
  [DOCUMENT_STATUS.CORRECTED]: [
    DOCUMENT_STATUS.CORRECTED,
    DOCUMENT_STATUS.VOIDED,
    DOCUMENT_STATUS.ARCHIVED,
  ],
  [DOCUMENT_STATUS.VOIDED]: [DOCUMENT_STATUS.ARCHIVED],
  [DOCUMENT_STATUS.ARCHIVED]: [],
};

export function canTransition(
  from: DocumentStatus,
  to: DocumentStatus
): boolean {
  return TRANSITIONS[from].includes(to);
}

export function requireTransition(
  from: DocumentStatus,
  to: DocumentStatus,
  entityType = "document"
): void {
  if (!canTransition(from, to)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Cannot transition ${entityType} from ${from} to ${to}.`,
    });
  }
}

export function isEditable(status: DocumentStatus): boolean {
  return status === DOCUMENT_STATUS.DRAFT;
}

export function requireEditable(
  status: DocumentStatus,
  entityType = "document"
): void {
  if (!isEditable(status)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `${entityType} is ${status} and cannot be edited.`,
    });
  }
}

export function isSignable(status: DocumentStatus): boolean {
  return status === DOCUMENT_STATUS.DRAFT;
}

export function requireSignable(
  status: DocumentStatus,
  entityType = "document"
): void {
  if (!isSignable(status)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Cannot sign ${entityType} with status ${status}.`,
    });
  }
}

export function isCorrectable(status: DocumentStatus): boolean {
  return (
    status === DOCUMENT_STATUS.SIGNED || status === DOCUMENT_STATUS.CORRECTED
  );
}

export function requireCorrectable(
  status: DocumentStatus,
  entityType = "document"
): void {
  if (!isCorrectable(status)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Cannot correct ${entityType} with status ${status}.`,
    });
  }
}

export function isVoidable(status: DocumentStatus): boolean {
  return (
    status === DOCUMENT_STATUS.DRAFT ||
    status === DOCUMENT_STATUS.SIGNED ||
    status === DOCUMENT_STATUS.CORRECTED
  );
}

export function requireVoidable(
  status: DocumentStatus,
  entityType = "document"
): void {
  if (!isVoidable(status)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Cannot void ${entityType} with status ${status}.`,
    });
  }
}

export function canPhysicallyDelete(
  status: DocumentStatus,
  _options?: { hasVersions?: boolean }
): boolean {
  return status === DOCUMENT_STATUS.DRAFT;
}

export function requireCanPhysicallyDelete(
  status: DocumentStatus,
  entityType = "document"
): void {
  if (!canPhysicallyDelete(status)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Cannot physically delete ${entityType} with status ${status}. Use void instead.`,
    });
  }
}

export interface DocumentVersionSignature {
  documentId: string;
  hashSha256: string;
  signedAt: string;
  signedByUserId: string;
  versionId: string;
  versionNo: number;
}

/**
 * Verify a clinical document signature by recomputing the hash from metadata.
 * Returns true if the signature hash matches the recomputed hash.
 */
export async function verifyClinicalDocumentSignature(version: {
  hashSha256: string;
  signatureHashSha256: string | null;
  signatureMetadataJson: Record<string, unknown> | null;
}): Promise<boolean> {
  if (!(version.signatureHashSha256 && version.signatureMetadataJson)) {
    return false;
  }

  const metadata =
    version.signatureMetadataJson as unknown as DocumentVersionSignature;
  const payload = JSON.stringify(metadata);
  const encoder = new TextEncoder();
  const data = encoder.encode(payload);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const recomputedHash = hashArray
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return recomputedHash === version.signatureHashSha256;
}
