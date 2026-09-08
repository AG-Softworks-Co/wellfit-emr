import type { AnyRouter, RouterClient } from "@orpc/server";

import { protectedProcedure, publicProcedure } from "../index";
import { adminRouter } from "./admin";
import { aiGovernanceRouter } from "./ai-governance";
import { appointmentsRouter } from "./appointments";
import { attachmentsRouter } from "./attachments";
import { auditEventsRouter } from "./audit-events";
import { billingItemsRouter } from "./billing-items";
import { bootstrapRouter } from "./bootstrap";
import { careHandoffsRouter } from "./care-handoffs";
import { clinicalDocumentsRouter } from "./clinical-documents";
import { clinicalRecordsRouter } from "./clinical-records";
import { consentsRouter } from "./consents";
import { coverageRouter } from "./coverage";
import { dashboardRouter } from "./dashboard";
import { dischargeRouter } from "./discharge";
import { emergencyRouter } from "./emergency";
import { encounterLocationsRouter } from "./encounter-locations";
import { encounterParticipantsRouter } from "./encounter-participants";
import { encountersRouter } from "./encounters";
import { facilitiesRouter } from "./facilities";
import { ihceBundlesRouter } from "./ihce-bundles";
import { incapacityCertificatesRouter } from "./incapacity-certificates";
import { interconsultationsRouter } from "./interconsultations";
import { masterDataRouter } from "./master-data";
import { medicationDispensesRouter } from "./medication-dispenses";
import { medicationOrdersRouter } from "./medication-orders";
import { notificationsRouter } from "./notifications";
import { patientContactsRouter } from "./patient-contacts";
import { patientCopyRequestsRouter } from "./patient-copy-requests";
import { patientDocumentsRouter } from "./patient-documents";
import { patientIdentifiersRouter } from "./patient-identifiers";
import { patientsRouter } from "./patients";
import { payersRouter } from "./payers";
import { practitionerRolesRouter } from "./practitioner-roles";
import { referralsRouter } from "./referrals";
import { retentionRecordsRouter } from "./retention-records";
import { ripsExportsRouter } from "./rips-exports";
import { ripsReferenceRouter } from "./rips-reference";
import { schedulingRouter } from "./scheduling";
import { securityRouter } from "./security";
import { serviceRequestsRouter } from "./service-requests";
import { staffAlertsRouter } from "./staff-alerts";
import { waitlistRouter } from "./waitlist";

const healthCheckProcedure = publicProcedure.handler(() => "OK");

const privateDataProcedure = protectedProcedure.handler(({ context }) => ({
  message: "This is private",
  user: context.session?.user,
}));

export interface AppRouter extends Record<string, AnyRouter> {
  admin: typeof adminRouter;
  aiGovernance: typeof aiGovernanceRouter;
  appointments: typeof appointmentsRouter;
  attachments: typeof attachmentsRouter;
  auditEvents: typeof auditEventsRouter;
  billingItems: typeof billingItemsRouter;
  bootstrap: typeof bootstrapRouter;
  careHandoffs: typeof careHandoffsRouter;
  clinicalDocuments: typeof clinicalDocumentsRouter;
  clinicalRecords: typeof clinicalRecordsRouter;
  consents: typeof consentsRouter;
  coverage: typeof coverageRouter;
  dashboard: typeof dashboardRouter;
  discharge: typeof dischargeRouter;
  emergency: typeof emergencyRouter;
  encounterLocations: typeof encounterLocationsRouter;
  encounterParticipants: typeof encounterParticipantsRouter;
  encounters: typeof encountersRouter;
  facilities: typeof facilitiesRouter;
  healthCheck: typeof healthCheckProcedure;
  ihceBundles: typeof ihceBundlesRouter;
  incapacityCertificates: typeof incapacityCertificatesRouter;
  interconsultations: typeof interconsultationsRouter;
  masterData: typeof masterDataRouter;
  medicationDispenses: typeof medicationDispensesRouter;
  medicationOrders: typeof medicationOrdersRouter;
  notifications: typeof notificationsRouter;
  patientContacts: typeof patientContactsRouter;
  patientCopyRequests: typeof patientCopyRequestsRouter;
  patientDocuments: typeof patientDocumentsRouter;
  patientIdentifiers: typeof patientIdentifiersRouter;
  patients: typeof patientsRouter;
  payers: typeof payersRouter;
  practitionerRoles: typeof practitionerRolesRouter;
  privateData: typeof privateDataProcedure;
  referrals: typeof referralsRouter;
  retentionRecords: typeof retentionRecordsRouter;
  ripsExports: typeof ripsExportsRouter;
  ripsReference: typeof ripsReferenceRouter;
  scheduling: typeof schedulingRouter;
  security: typeof securityRouter;
  serviceRequests: typeof serviceRequestsRouter;
  staffAlerts: typeof staffAlertsRouter;
  waitlist: typeof waitlistRouter;
}

export const appRouter: AppRouter = {
  admin: adminRouter,
  appointments: appointmentsRouter,
  attachments: attachmentsRouter,
  auditEvents: auditEventsRouter,
  bootstrap: bootstrapRouter,
  billingItems: billingItemsRouter,
  clinicalDocuments: clinicalDocumentsRouter,
  clinicalRecords: clinicalRecordsRouter,
  consents: consentsRouter,
  dashboard: dashboardRouter,
  coverage: coverageRouter,
  aiGovernance: aiGovernanceRouter,
  careHandoffs: careHandoffsRouter,
  discharge: dischargeRouter,
  emergency: emergencyRouter,
  encounterLocations: encounterLocationsRouter,
  encounterParticipants: encounterParticipantsRouter,
  encounters: encountersRouter,
  facilities: facilitiesRouter,
  healthCheck: healthCheckProcedure,
  ihceBundles: ihceBundlesRouter,
  incapacityCertificates: incapacityCertificatesRouter,
  interconsultations: interconsultationsRouter,
  masterData: masterDataRouter,
  medicationDispenses: medicationDispensesRouter,
  medicationOrders: medicationOrdersRouter,
  patientContacts: patientContactsRouter,
  patientCopyRequests: patientCopyRequestsRouter,
  patientDocuments: patientDocumentsRouter,
  patientIdentifiers: patientIdentifiersRouter,
  notifications: notificationsRouter,
  patients: patientsRouter,
  payers: payersRouter,
  practitionerRoles: practitionerRolesRouter,
  privateData: privateDataProcedure,
  referrals: referralsRouter,
  retentionRecords: retentionRecordsRouter,
  ripsExports: ripsExportsRouter,
  ripsReference: ripsReferenceRouter,
  scheduling: schedulingRouter,
  waitlist: waitlistRouter,
  security: securityRouter,
  staffAlerts: staffAlertsRouter,
  serviceRequests: serviceRequestsRouter,
};
export type AppRouterClient = RouterClient<typeof appRouter>;
