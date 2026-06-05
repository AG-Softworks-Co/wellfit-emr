/** Permission codes mirrored from `packages/api/src/security/permissions.ts`. */
export const PERMISSIONS = {
  PATIENTS_READ: "patients.read",
  PATIENTS_WRITE: "patients.write",
  ENCOUNTERS_READ: "encounters.read",
  ENCOUNTERS_WRITE: "encounters.write",
  CLINICAL_RECORDS_READ: "clinical_records.read",
  CLINICAL_RECORDS_WRITE: "clinical_records.write",
  CLINICAL_DOCUMENTS_READ: "clinical_documents.read",
  CLINICAL_DOCUMENTS_WRITE: "clinical_documents.write",
  CLINICAL_DOCUMENTS_SIGN: "clinical_documents.sign",
  ATTACHMENTS_READ: "attachments.read",
  ATTACHMENTS_WRITE: "attachments.write",
  ATTACHMENTS_DOWNLOAD: "attachments.download",
  BILLING_READ: "billing.read",
  BILLING_WRITE: "billing.write",
  RIPS_READ: "rips.read",
  RIPS_SYNC: "rips.sync",
  RIPS_EXPORT: "rips.export",
  IHCE_READ: "ihce.read",
  IHCE_EXPORT: "ihce.export",
  AUDIT_READ: "audit.read",
  AUDIT_WRITE_INTERNAL: "audit.write_internal",
  ADMIN_USERS_READ: "admin.users.read",
  ADMIN_USERS_MANAGE: "admin.users.manage",
  SUPPORT_IMPERSONATE: "support.impersonate",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
