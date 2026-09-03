import { createRouterClient } from "@orpc/server";
import { hashAuthPassword } from "@wellfit-emr/auth";
import { db } from "@wellfit-emr/db";
import { account, user } from "@wellfit-emr/db/schema/auth";
import {
  allergyIntolerance,
  appointment,
  appointmentType,
  appointmentWaitlist,
  attachmentLink,
  billingItem,
  binaryObject,
  clinicalDocument,
  clinicalDocumentVersion,
  clinicalRole,
  consentRecord,
  coverage,
  dataDisclosureAuthorization,
  diagnosis,
  diagnosticReport,
  documentSection,
  encounter,
  encounterParticipant,
  ihceBundle,
  incapacityCertificate,
  interconsultation,
  medicationAdministration,
  medicationOrder,
  notification,
  observation,
  organization,
  patient,
  patientContact,
  patientIdentifier,
  payer,
  practitioner,
  practitionerRole,
  practitionerSchedule,
  procedureRecord,
  ripsExport,
  scheduleBlock,
  serviceRequest,
  serviceUnit,
  site,
  userClinicalRole,
  userPractitionerLink,
} from "@wellfit-emr/db/schema/clinical";
import { ripsReferenceEntry } from "@wellfit-emr/db/schema/rips-reference";
import { and, asc, eq, gte, inArray, like, sql } from "drizzle-orm";
import { enqueueNotificationSafe } from "./notifications/enqueue";
import { appRouter } from "./routers/index";
import { localDateKey } from "./scheduling/waitlist";
import { CLINICAL_ROLES } from "./security/permissions";
import { syncRbacMatrix } from "./security/rbac-sync";
import {
  createSeedContext,
  ensureSeedUserExists,
  SEED_USER,
} from "./test-utils";

/*
 * ─────────────────────────────────────────────────────────────────────────────
 *  WELLFIT EMR — COMPREHENSIVE SEED + INTEGRATION TEST FOUNDATION
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  This file serves dual purpose:
 *  1. SEED: Populates the database with realistic, coherent EMR data.
 *  2. TEST FOUNDATION: Uses the real oRPC routers (not direct DB inserts),
 *     so every seed operation is also an end-to-end integration test.
 *
 *  CRITICAL: All RIPS/SISPRO catalog codes are fetched dynamically after
 *  syncing with the state API. NO codes are hardcoded.
 *
 *  Run:  bun run packages/api/src/seed.ts
 * ─────────────────────────────────────────────────────────────────────────────
 */

// ─── Logger ─────────────────────────────────────────────────────────────────

const PREFIX = "[SEED]";

function log(step: string, message: string) {
  console.log(`${PREFIX} ${step.padEnd(16)} | ${message}`);
}

function logError(step: string, message: string) {
  console.error(`${PREFIX} ${step.padEnd(16)} | ERROR: ${message}`);
}

// ─── Seed Cleanup ───────────────────────────────────────────────────────────

async function cleanSeedData(): Promise<void> {
  log("CLEAN", "Removing previous seed data...");

  await db.run(sql`PRAGMA foreign_keys = OFF`);

  await db.delete(attachmentLink);
  await db.delete(binaryObject);
  await db.delete(ihceBundle);
  await db.delete(ripsExport);
  await db.delete(dataDisclosureAuthorization);
  await db.delete(consentRecord);
  await db.delete(incapacityCertificate);
  await db.delete(interconsultation);
  await db.delete(diagnosticReport);
  await db.delete(serviceRequest);
  await db.delete(documentSection);
  await db.delete(clinicalDocumentVersion);
  await db.delete(clinicalDocument);
  await db.delete(medicationAdministration);
  await db.delete(medicationOrder);
  await db.delete(observation);
  await db.delete(procedureRecord);
  await db.delete(diagnosis);
  await db.delete(encounterParticipant);
  await db.delete(encounter);
  await db.delete(notification);
  await db.delete(appointmentWaitlist);
  await db.delete(appointment);
  await db.delete(practitionerSchedule);
  await db.delete(scheduleBlock);
  await db.delete(appointmentType);
  await db.delete(allergyIntolerance);
  await db.delete(coverage);
  await db.delete(patientContact);
  await db.delete(patientIdentifier);
  await db.delete(patient);
  await db.delete(userPractitionerLink);
  await db.delete(practitionerRole);
  await db.delete(practitioner);
  await db.delete(payer);
  await db.delete(serviceUnit);
  await db.delete(site);
  await db.delete(organization);

  await db.run(sql`PRAGMA foreign_keys = ON`);

  log("CLEAN", "Previous seed data removed.");
}

async function hasExistingSeedData(): Promise<boolean> {
  const [org] = await db
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.repsCode, "1234567890"))
    .limit(1);
  return !!org;
}

// ─── Router Client ──────────────────────────────────────────────────────────

// biome-ignore lint/suspicious/noExplicitAny: Router client proxy typing is complex; runtime structure is verified by usage.
type SeedClient = any;

let routerClient: SeedClient;

function getClient(): SeedClient {
  if (!routerClient) {
    const context = createSeedContext(db);
    routerClient = createRouterClient(appRouter, { context });
  }
  return routerClient;
}

// ─── Test Users (one per clinical role) ────────────────────────────────────

export const TEST_USER_PASSWORD = "Wellfit2026!";

const ROLE_TEST_USERS: ReadonlyArray<{
  role: string;
  email: string;
  name: string;
}> = [
  {
    role: CLINICAL_ROLES.PHYSICIAN,
    email: "physician@wellfit.local",
    name: "Test Médico",
  },
  {
    role: CLINICAL_ROLES.NURSE,
    email: "nurse@wellfit.local",
    name: "Test Enfermera",
  },
  {
    role: CLINICAL_ROLES.RECEPTION,
    email: "reception@wellfit.local",
    name: "Test Admisión",
  },
  {
    role: CLINICAL_ROLES.SCHEDULING_SUPERVISOR,
    email: "scheduling-supervisor@wellfit.local",
    name: "Test Supervisor Agenda",
  },
  {
    role: CLINICAL_ROLES.BILLING,
    email: "billing@wellfit.local",
    name: "Test Facturación",
  },
  {
    role: CLINICAL_ROLES.AUDITOR,
    email: "auditor@wellfit.local",
    name: "Test Auditor",
  },
  {
    role: CLINICAL_ROLES.SECURITY_ADMIN,
    email: "security-admin@wellfit.local",
    name: "Test Seguridad",
  },
  {
    role: CLINICAL_ROLES.SUPPORT,
    email: "support@wellfit.local",
    name: "Test Soporte",
  },
  {
    role: CLINICAL_ROLES.PATIENT_PORTAL,
    email: "patient-portal@wellfit.local",
    name: "Test Portal Paciente",
  },
];

/** Creates one login-enabled test user per clinical role (dev/QR matrix testing). */
async function createRoleTestUsers(primarySiteId: string): Promise<void> {
  const passwordHash = await hashAuthPassword(TEST_USER_PASSWORD);
  const roles = await db.select().from(clinicalRole);
  const roleByCode = new Map(roles.map((role) => [role.code, role]));

  for (const spec of ROLE_TEST_USERS) {
    const role = roleByCode.get(spec.role);
    if (!role) {
      throw new Error(`RBAC sync did not create role: ${spec.role}`);
    }
    const userId = `test-${spec.role}-user`;
    await db
      .insert(user)
      .values({
        id: userId,
        email: spec.email,
        name: spec.name,
        role: "user",
        emailVerified: true,
        banned: false,
        banReason: null,
        banExpires: null,
        twoFactorEnabled: false,
        image: null,
      })
      .onConflictDoNothing();
    await db
      .insert(account)
      .values({
        id: `test-${spec.role}-credential`,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
      })
      .onConflictDoNothing();
    // Re-grant role deterministically (no unique constraint on user+role).
    await db
      .delete(userClinicalRole)
      .where(
        and(
          eq(userClinicalRole.userId, userId),
          eq(userClinicalRole.roleId, role.id)
        )
      );
    await db.insert(userClinicalRole).values({
      id: crypto.randomUUID(),
      userId,
      roleId: role.id,
      siteId: primarySiteId,
      effectiveFrom: new Date("2024-01-01T08:00:00-05:00"),
    });
    log(
      "AUTH",
      `Test user ${spec.email} → ${spec.role} @ site ${primarySiteId}`
    );
  }
}

// ─── RIPS Code Resolver ─────────────────────────────────────────────────────

interface CodeCache {
  [tableName: string]: Map<string, string>;
}

function removeAccents(str: string): string {
  return str.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

const codeCache: CodeCache = {};

async function resolveCode(
  tableName: string,
  searchTerm: string
): Promise<string> {
  if (!codeCache[tableName]) {
    codeCache[tableName] = new Map();
  }

  const cached = codeCache[tableName].get(searchTerm);
  if (cached) {
    return cached;
  }

  const normalized = removeAccents(searchTerm);
  const variations = [
    searchTerm,
    searchTerm.toUpperCase(),
    searchTerm.toLowerCase(),
    normalized,
    normalized.toUpperCase(),
    normalized.toLowerCase(),
  ];

  for (const term of variations) {
    const baseWhere = and(
      eq(ripsReferenceEntry.tableName, tableName),
      eq(ripsReferenceEntry.enabled, true)
    );

    // Prefer exact prefix match for more precise results
    const [prefixEntry] = await db
      .select({ code: ripsReferenceEntry.code })
      .from(ripsReferenceEntry)
      .where(and(baseWhere, like(ripsReferenceEntry.name, `${term}%`)))
      .orderBy(ripsReferenceEntry.name)
      .limit(1);

    if (prefixEntry) {
      codeCache[tableName].set(searchTerm, prefixEntry.code);
      return prefixEntry.code;
    }

    // Fallback to substring match
    const [entry] = await db
      .select({ code: ripsReferenceEntry.code })
      .from(ripsReferenceEntry)
      .where(and(baseWhere, like(ripsReferenceEntry.name, `%${term}%`)))
      .orderBy(ripsReferenceEntry.name)
      .limit(1);

    if (entry) {
      codeCache[tableName].set(searchTerm, entry.code);
      return entry.code;
    }
  }

  throw new Error(
    `No enabled RIPS code found in '${tableName}' matching '${searchTerm}'. ` +
      "Sync catalogs first or use a different search term."
  );
}

async function getAnyEnabledCode(tableName: string): Promise<string> {
  if (!codeCache[tableName]) {
    codeCache[tableName] = new Map();
  }

  const cached = codeCache[tableName].get("__any__");
  if (cached) {
    return cached;
  }

  const [entry] = await db
    .select({ code: ripsReferenceEntry.code })
    .from(ripsReferenceEntry)
    .where(
      and(
        eq(ripsReferenceEntry.tableName, tableName),
        eq(ripsReferenceEntry.enabled, true)
      )
    )
    .limit(1);

  if (!entry) {
    throw new Error(
      `No enabled codes found in '${tableName}'. Sync catalogs first.`
    );
  }

  codeCache[tableName].set("__any__", entry.code);
  return entry.code;
}

async function getFirstEnabledReferences(
  tableName: string,
  limit: number
): Promise<Array<{ code: string; name: string }>> {
  const entries = await db
    .select({ code: ripsReferenceEntry.code, name: ripsReferenceEntry.name })
    .from(ripsReferenceEntry)
    .where(
      and(
        eq(ripsReferenceEntry.tableName, tableName),
        eq(ripsReferenceEntry.enabled, true)
      )
    )
    .orderBy(ripsReferenceEntry.name)
    .limit(limit);

  if (entries.length < limit) {
    throw new Error(
      `Expected at least ${limit} enabled codes in '${tableName}', found ${entries.length}.`
    );
  }

  return entries;
}

async function hashText(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// ─── Catalog Sync ───────────────────────────────────────────────────────────

async function syncCatalogs() {
  log("SYNC", "Starting SISPRO catalog synchronization...");
  const client = getClient();
  const result = await client.ripsReference.syncAll();

  if (result.errors.length > 0) {
    logError("SYNC", `${result.errors.length} tables failed to sync`);
    for (const err of result.errors) {
      logError("SYNC", `  - ${err}`);
    }
  }

  log("SYNC", `Completed. ${result.synced} tables synchronized.`);
  return result;
}

// ─── Facility Setup ─────────────────────────────────────────────────────────

interface FacilityContext {
  organizationId: string;
  payers: Array<{ id: string; name: string; code: string }>;
  practitioners: Array<{ id: string; fullName: string; specialty: string }>;
  serviceUnitId: string;
  serviceUnits: Array<{ id: string; name: string; careSetting: string }>;
  siteId: string;
  sites: Array<{ id: string; name: string }>;
}

async function createFacilities(): Promise<FacilityContext> {
  log("FACILITIES", "Creating base facilities...");
  const client = getClient();

  const org = await client.facilities.createOrganization({
    name: "Clínica WellFit Principal",
    repsCode: "1234567890",
    status: "active",
    taxId: "900123456",
  });
  log("FACILITIES", `Organization: ${org.name} (${org.id})`);

  const site = await client.facilities.createSite({
    organizationId: org.id,
    siteCode: "WF-BOG-01",
    name: "Sede Bogotá Norte",
    municipalityCode: await getAnyEnabledCode("Municipio"),
    address: "Calle 100 # 15-30, Bogotá D.C.",
  });
  log("FACILITIES", `Site: ${site.name} (${site.id})`);

  const unit = await client.facilities.createServiceUnit({
    siteId: site.id,
    serviceCode: "CON-EXT",
    name: "Consulta Externa",
    careSetting: "ambulatory",
  });
  log("FACILITIES", `Service Unit: ${unit.name} (${unit.id})`);

  const siteSur = await client.facilities.createSite({
    organizationId: org.id,
    siteCode: "WF-BOG-02",
    name: "Sede Bogotá Sur",
    municipalityCode: await resolveCode("Municipio", "Bogotá"),
    address: "Carrera 30 # 12-45, Bogotá D.C.",
  });

  const urgentUnit = await client.facilities.createServiceUnit({
    siteId: site.id,
    serviceCode: "URG-24H",
    name: "Urgencias 24 horas",
    careSetting: "urgent-care",
  });

  const imagingUnit = await client.facilities.createServiceUnit({
    siteId: siteSur.id,
    serviceCode: "IMG-DX",
    name: "Imagenología diagnóstica",
    careSetting: "diagnostic",
  });

  const labUnit = await client.facilities.createServiceUnit({
    siteId: siteSur.id,
    serviceCode: "LAB-CLI",
    name: "Laboratorio clínico",
    careSetting: "diagnostic",
  });

  const practitionerData = [
    { fullName: "Dra. Carolina Mendoza", specialty: "Medicina Interna" },
    { fullName: "Dr. Fernando Castillo", specialty: "Cardiología" },
    { fullName: "Dra. Isabel Ramírez", specialty: "Pediatría" },
    { fullName: "Dr. Andrés Peña", specialty: "Dermatología" },
    { fullName: "Dra. Juliana Morales", specialty: "Psiquiatría" },
    { fullName: "Dr. Ricardo Salazar", specialty: "Gastroenterología" },
    { fullName: "Dra. Natalia Vargas", specialty: "Ginecología y Obstetricia" },
    { fullName: "Dr. Daniel Ortega", specialty: "Ortopedia y Traumatología" },
    { fullName: "Dra. Valentina Suárez", specialty: "Medicina General" },
    { fullName: "Dr. Mateo Hernández", specialty: "Neumología" },
    { fullName: "Dra. Camila Restrepo", specialty: "Endocrinología" },
    { fullName: "Dr. Juan Pablo Mejía", specialty: "Radiología" },
    { fullName: "Dra. Marcela Ortiz", specialty: "Laboratorio Clínico" },
    { fullName: "Dr. Esteban Cárdenas", specialty: "Urgencias" },
    { fullName: "Dra. Paola Benítez", specialty: "Enfermería Jefe" },
    { fullName: "Dr. Santiago León", specialty: "Fisiatría" },
    { fullName: "Dra. Manuela Arias", specialty: "Nutrición Clínica" },
    { fullName: "Dr. Felipe Navarro", specialty: "Medicina Familiar" },
    { fullName: "Dra. Daniela Acosta", specialty: "Psicología Clínica" },
    { fullName: "Dr. Nicolás Rivas", specialty: "Cirugía General" },
  ];

  const practitioners: Array<{
    fullName: string;
    id: string;
    specialty: string;
  }> = [];
  const docType = await getAnyEnabledCode("TipoIdPISIS");

  for (const [index, p] of practitionerData.entries()) {
    const docNum = String(52_000_000 + index);
    const created = await client.facilities.createPractitioner({
      documentType: docType,
      documentNumber: docNum,
      fullName: p.fullName,
      active: true,
      rethusNumber: `RET-${docNum}`,
    });
    practitioners.push({
      id: created.id,
      fullName: created.fullName,
      specialty: p.specialty,
    });
    await db.insert(practitionerRole).values({
      id: crypto.randomUUID(),
      practitionerId: created.id,
      organizationId: org.id,
      // Los 4 primeros profesionales llevan parrilla demo en la sede Norte
      // (`createSchedulingData`): `schedules.create` exige rol vigente en la
      // sede, así que su rol queda ahí. El resto alterna sedes para la demo.
      siteId: index < 4 || index % 2 === 0 ? site.id : siteSur.id,
      roleCode: p.specialty,
      startAt: new Date("2024-01-01T08:00:00-05:00"),
    });
    log("FACILITIES", `Practitioner: ${created.fullName}`);
  }

  const primaryPractitioner = practitioners[0];
  if (primaryPractitioner) {
    await db.insert(userPractitionerLink).values({
      id: crypto.randomUUID(),
      userId: SEED_USER.id,
      practitionerId: primaryPractitioner.id,
      linkType: "primary",
      effectiveFrom: new Date("2024-01-01T08:00:00-05:00"),
    });
  }

  const payerReferences = await getFirstEnabledReferences("CodigoEAPByNit", 3);

  const payers: Array<{ id: string; name: string; code: string }> = [];
  for (const [index, payerReference] of payerReferences.entries()) {
    const [createdPayer] = await db
      .insert(payer)
      .values({
        id: crypto.randomUUID(),
        payerType: index === 2 ? "prepaid" : "eps",
        name: payerReference.name,
        code: payerReference.code,
        status: "active",
      })
      .returning();

    if (createdPayer) {
      payers.push(createdPayer);
      log("FACILITIES", `Payer: ${createdPayer.name}`);
    }
  }

  return {
    organizationId: org.id,
    payers,
    siteId: site.id,
    serviceUnitId: unit.id,
    serviceUnits: [
      { id: unit.id, name: unit.name, careSetting: unit.careSetting },
      {
        id: urgentUnit.id,
        name: urgentUnit.name,
        careSetting: urgentUnit.careSetting,
      },
      {
        id: imagingUnit.id,
        name: imagingUnit.name,
        careSetting: imagingUnit.careSetting,
      },
      { id: labUnit.id, name: labUnit.name, careSetting: labUnit.careSetting },
    ],
    sites: [
      { id: site.id, name: site.name },
      { id: siteSur.id, name: siteSur.name },
    ],
    practitioners,
  };
}

// ─── Patient Narratives ─────────────────────────────────────────────────────

interface EncounterNarrative {
  appointmentReason: string;
  causeExternalSearch: string;
  condicionDestinoSearch: string;
  diagnosis: Array<{
    cie10Search: string;
    description: string;
    diagnosisTypeSearch: string;
  }>;
  encounterClassSearch: string;
  finalidadSearch: string;
  modalitySearch: string;
  notes?: string;
  observations: Array<{
    codeSearch?: string;
    observationType: string;
    unit?: string;
    valueNum?: number;
    valueText?: string;
  }>;
  procedures: Array<{
    cupsSearch: string;
    description: string;
  }>;
  reasonForVisit: string;
  serviceRequestSearch?: string;
  status: string;
}

interface PatientNarrative {
  birthDate: string;
  countrySearch: string;
  encounters: EncounterNarrative[];
  firstName: string;
  genderIdentity?: string;
  lastName1: string;
  lastName2: string;
  middleName?: string;
  municipalitySearch: string;
  sexAtBirth: string;
  zoneSearch: string;
}

function createNarratives(): PatientNarrative[] {
  return [
    {
      firstName: "María Elena",
      middleName: "",
      lastName1: "Rojas",
      lastName2: "Pérez",
      birthDate: "1967-03-15",
      sexAtBirth: "M",
      genderIdentity: "F",
      countrySearch: "Colombia",
      municipalitySearch: "Bogotá",
      zoneSearch: "Urbano",
      encounters: [
        {
          appointmentReason: "Control de diabetes mellitus tipo 2",
          reasonForVisit:
            "Control rutinario de diabetes. Paciente refiere poliuria y polidipsia leve.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "DETECCION TEMPRANA",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "DIABETES MELLITUS",
              description: "Diabetes mellitus tipo 2",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
            {
              cie10Search: "HIPERTENSION ESENCIAL",
              description: "Hipertensión esencial primaria",
              diagnosisTypeSearch: "Confirmado nuevo",
            },
          ],
          observations: [
            {
              observationType: "blood-pressure-systolic",
              valueNum: 145,
              unit: "mmHg",
            },
            {
              observationType: "blood-pressure-diastolic",
              valueNum: 92,
              unit: "mmHg",
            },
            { observationType: "weight", valueNum: 78, unit: "kg" },
            { observationType: "height", valueNum: 162, unit: "cm" },
            {
              observationType: "glucose-fasting",
              valueNum: 142,
              unit: "mg/dL",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta de medicina interna",
            },
          ],
        },
        {
          appointmentReason: "Seguimiento diabetes - ajuste medicación",
          reasonForVisit:
            "Seguimiento a 3 meses. HbA1c previa 8.2%. Adherencia parcial a dieta.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "DIABETES MELLITUS",
              description: "Diabetes mellitus tipo 2",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
            {
              cie10Search: "HIPERLIPIDEMIA MIXTA",
              description: "Dislipidemia mixta",
              diagnosisTypeSearch: "Confirmado nuevo",
            },
          ],
          observations: [
            {
              observationType: "blood-pressure-systolic",
              valueNum: 138,
              unit: "mmHg",
            },
            {
              observationType: "blood-pressure-diastolic",
              valueNum: 88,
              unit: "mmHg",
            },
            {
              observationType: "glucose-fasting",
              valueNum: 128,
              unit: "mg/dL",
            },
            {
              observationType: "hba1c",
              valueNum: 72,
              valueText: "7.2%",
              unit: "%",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta de control crónico",
            },
            {
              cupsSearch: "LABORATORIO",
              description: "Perfil lipídico y HbA1c",
            },
          ],
        },
        {
          appointmentReason: "Control mensual diabetes",
          reasonForVisit:
            "Control mensual. Paciente asintomática. Cumple con ejercicio y dieta.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "DIABETES MELLITUS",
              description: "Diabetes mellitus tipo 2 controlada",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            {
              observationType: "blood-pressure-systolic",
              valueNum: 132,
              unit: "mmHg",
            },
            {
              observationType: "blood-pressure-diastolic",
              valueNum: 84,
              unit: "mmHg",
            },
            {
              observationType: "glucose-fasting",
              valueNum: 118,
              unit: "mg/dL",
            },
            {
              observationType: "weight",
              valueNum: 75,
              unit: "kg",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta de control",
            },
          ],
        },
      ],
    },
    {
      firstName: "Carlos Andrés",
      middleName: "",
      lastName1: "Martínez",
      lastName2: "Giraldo",
      birthDate: "1991-08-22",
      sexAtBirth: "H",
      genderIdentity: "M",
      countrySearch: "Colombia",
      municipalitySearch: "Bogotá",
      zoneSearch: "Urbano",
      encounters: [
        {
          appointmentReason: "Crisis de asma leve",
          reasonForVisit:
            "Paciente refiere disnea expiratoria y sibilancias post-ejercicio.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "ASMA",
              description: "Asma alérgica leve persistente",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            {
              observationType: "respiratory-rate",
              valueNum: 22,
              unit: "rpm",
            },
            {
              observationType: "oxygen-saturation",
              valueNum: 96,
              unit: "%",
            },
            {
              observationType: "peak-flow",
              valueNum: 420,
              unit: "L/min",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta medicina general",
            },
            {
              cupsSearch: "ESPIROMETRIA",
              description: "Espirometría con broncodilatador",
            },
          ],
        },
        {
          appointmentReason: "Control asma - ajuste inhaladores",
          reasonForVisit:
            "Seguimiento post-espirometría. FEV1 85% del teórico. Buena técnica inhalatoria.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "ASMA",
              description: "Asma alérgica leve persistente",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            {
              observationType: "peak-flow",
              valueNum: 480,
              unit: "L/min",
            },
            {
              observationType: "oxygen-saturation",
              valueNum: 98,
              unit: "%",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta control asma",
            },
          ],
        },
      ],
    },
    {
      firstName: "Ana Lucía",
      middleName: "",
      lastName1: "Fernández",
      lastName2: "Suárez",
      birthDate: "1997-05-10",
      sexAtBirth: "M",
      genderIdentity: "F",
      countrySearch: "Colombia",
      municipalitySearch: "Bogotá",
      zoneSearch: "Urbano",
      encounters: [
        {
          appointmentReason: "Control prenatal primer trimestre",
          reasonForVisit:
            "Gestante de 10 semanas. Sin nauseas severas. Antecedentes familiales negativos.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "DETECCION TEMPRANA",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "EMBARAZO",
              description: "Embarazo de 10 semanas",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            { observationType: "weight", valueNum: 62, unit: "kg" },
            {
              observationType: "blood-pressure-systolic",
              valueNum: 110,
              unit: "mmHg",
            },
            {
              observationType: "blood-pressure-diastolic",
              valueNum: 70,
              unit: "mmHg",
            },
            { observationType: "heart-rate", valueNum: 88, unit: "bpm" },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta prenatal",
            },
            {
              cupsSearch: "ECOGRAFIA",
              description: "Ultrasonido obstétrico transabdominal",
            },
          ],
        },
        {
          appointmentReason: "Control prenatal segundo trimestre",
          reasonForVisit:
            "Gestante de 24 semanas. Feto activo. Sin edemas. Peso ganado 4kg.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "EMBARAZO",
              description: "Embarazo de 24 semanas",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            { observationType: "weight", valueNum: 66, unit: "kg" },
            {
              observationType: "blood-pressure-systolic",
              valueNum: 108,
              unit: "mmHg",
            },
            {
              observationType: "blood-pressure-diastolic",
              valueNum: 68,
              unit: "mmHg",
            },
            {
              observationType: "fundal-height",
              valueNum: 24,
              unit: "cm",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta prenatal",
            },
            {
              cupsSearch: "ECOGRAFIA",
              description: "Ecografía morfológica fetal",
            },
          ],
        },
        {
          appointmentReason: "Control prenatal tercer trimestre",
          reasonForVisit:
            "Gestante de 34 semanas. Feto en posición cefálica. Sin proteinuria.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "EMBARAZO",
              description: "Embarazo de 34 semanas",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            { observationType: "weight", valueNum: 70, unit: "kg" },
            {
              observationType: "blood-pressure-systolic",
              valueNum: 112,
              unit: "mmHg",
            },
            {
              observationType: "blood-pressure-diastolic",
              valueNum: 72,
              unit: "mmHg",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta prenatal",
            },
          ],
        },
      ],
    },
    {
      firstName: "Jorge Luis",
      middleName: "",
      lastName1: "Gómez",
      lastName2: "Vásquez",
      birthDate: "1953-11-30",
      sexAtBirth: "H",
      genderIdentity: "M",
      countrySearch: "Colombia",
      municipalitySearch: "Bogotá",
      zoneSearch: "Urbano",
      encounters: [
        {
          appointmentReason: "Control EPOC e insuficiencia cardíaca",
          reasonForVisit:
            "Paciente con disnea clase funcional NYHA II. Edemas leves en miembros inferiores.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "ENFERMEDAD PULMONAR OBSTRUCTIVA CRONICA",
              description: "Enfermedad pulmonar obstructiva crónica",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
            {
              cie10Search: "INSUFICIENCIA CARDIACA CONGESTIVA",
              description: "Insuficiencia cardíaca congestiva",
              diagnosisTypeSearch: "Confirmado nuevo",
            },
            {
              cie10Search: "ARTROSIS",
              description: "Artrosis de rodillas bilateral",
              diagnosisTypeSearch: "Confirmado nuevo",
            },
          ],
          observations: [
            {
              observationType: "oxygen-saturation",
              valueNum: 91,
              unit: "%",
            },
            {
              observationType: "respiratory-rate",
              valueNum: 24,
              unit: "rpm",
            },
            {
              observationType: "heart-rate",
              valueNum: 92,
              unit: "bpm",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta medicina interna",
            },
            {
              cupsSearch: "ELECTROCARDIOGRAMA",
              description: "Electrocardiograma de 12 derivaciones",
            },
          ],
        },
        {
          appointmentReason: "Seguimiento EPOC - exacerbación leve",
          reasonForVisit:
            "Exacerbación leve de EPOC post-IRA. Aumento de esputo purulento.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "ENFERMEDAD PULMONAR OBSTRUCTIVA CRONICA",
              description: "EPOC con exacerbación aguda leve",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            {
              observationType: "oxygen-saturation",
              valueNum: 89,
              unit: "%",
            },
            {
              observationType: "respiratory-rate",
              valueNum: 26,
              unit: "rpm",
            },
            {
              observationType: "temperature",
              valueNum: 37.8,
              unit: "°C",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta urgencias menor",
            },
            {
              cupsSearch: "RADIOGRAFIA",
              description: "Radiografía de tórax PA y lateral",
            },
          ],
        },
      ],
    },
    {
      firstName: "Sofia Isabel",
      middleName: "",
      lastName1: "Medina",
      lastName2: "López",
      birthDate: "2019-02-14",
      sexAtBirth: "M",
      genderIdentity: "F",
      countrySearch: "Colombia",
      municipalitySearch: "Bogotá",
      zoneSearch: "Urbano",
      encounters: [
        {
          appointmentReason: "Control pediátrico - crisis asmática",
          reasonForVisit:
            "Niña de 5 años con sibilancias nocturnas 2x semana. Sin fiebre.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "ASMA",
              description: "Asma intermitente pediátrica",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
            {
              cie10Search: "RINITIS ALERGICA",
              description: "Rinitis alérgica estacional",
              diagnosisTypeSearch: "Confirmado nuevo",
            },
          ],
          observations: [
            {
              observationType: "oxygen-saturation",
              valueNum: 97,
              unit: "%",
            },
            {
              observationType: "respiratory-rate",
              valueNum: 28,
              unit: "rpm",
            },
            {
              observationType: "weight",
              valueNum: 18,
              unit: "kg",
            },
            {
              observationType: "height",
              valueNum: 108,
              unit: "cm",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta pediatría",
            },
          ],
        },
        {
          appointmentReason: "Control pediátrico - seguimiento asma",
          reasonForVisit:
            "Mejoría con salbutamol PRN. Sin despertares nocturnos esta semana.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "ASMA",
              description: "Asma intermitente pediátrica en control",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            {
              observationType: "oxygen-saturation",
              valueNum: 99,
              unit: "%",
            },
            {
              observationType: "respiratory-rate",
              valueNum: 24,
              unit: "rpm",
            },
            {
              observationType: "weight",
              valueNum: 18.5,
              unit: "kg",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta pediatría de control",
            },
          ],
        },
      ],
    },
    {
      firstName: "Roberto Alejandro",
      middleName: "",
      lastName1: "Vega",
      lastName2: "Cárdenas",
      birthDate: "1980-06-05",
      sexAtBirth: "H",
      genderIdentity: "M",
      countrySearch: "Colombia",
      municipalitySearch: "Bogotá",
      zoneSearch: "Urbano",
      encounters: [
        {
          appointmentReason: "Dolor lumbar agudo post-levantamiento",
          reasonForVisit:
            "Dolor lumbar derecho irradiado a glúteo post-levantamiento de peso. EVA 7/10.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "OTRO TIPO DE ACCIDENTE",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "DORSALGIA",
              description: "Lumbalgia aguda mecánica",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
            {
              cie10Search: "CIATICA",
              description: "Ciática L5 derecha sospechada",
              diagnosisTypeSearch: "Confirmado nuevo",
            },
          ],
          observations: [
            { observationType: "pain-scale", valueNum: 7, unit: "EVA" },
            {
              observationType: "blood-pressure-systolic",
              valueNum: 135,
              unit: "mmHg",
            },
            {
              observationType: "blood-pressure-diastolic",
              valueNum: 85,
              unit: "mmHg",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta ortopedia",
            },
            {
              cupsSearch: "RADIOGRAFIA",
              description: "Radiografía de columna lumbosacra",
            },
          ],
        },
        {
          appointmentReason: "Seguimiento lumbalgia - resultado RM",
          reasonForVisit:
            "RM muestra hernia discal L4-L5 moderada. Dolor mejorado EVA 3/10.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "TRASTORNOS DE DISCO LUMBAR",
              description: "Hernia de disco lumbar L4-L5",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            { observationType: "pain-scale", valueNum: 3, unit: "EVA" },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta ortopedia de control",
            },
            {
              cupsSearch: "FISIOTERAPIA",
              description: "Sesión de fisioterapia rehabilitadora",
            },
          ],
        },
      ],
    },
    {
      firstName: "Diana Patricia",
      middleName: "",
      lastName1: "Castro",
      lastName2: "Morales",
      birthDate: "1986-09-18",
      sexAtBirth: "M",
      genderIdentity: "F",
      countrySearch: "Colombia",
      municipalitySearch: "Bogotá",
      zoneSearch: "Urbano",
      encounters: [
        {
          appointmentReason:
            "Primera consulta - ansiedad y síntomas depresivos",
          reasonForVisit:
            "Paciente refiere ansiedad generalizada, insomnio y disforia de 3 meses de evolución.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "TRASTORNO DE ANSIEDAD GENERALIZADA",
              description: "Trastorno de ansiedad generalizada",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
            {
              cie10Search: "TRASTORNO MIXTO DE ANSIEDAD Y DEPRESION",
              description: "Episodio depresivo leve",
              diagnosisTypeSearch: "Confirmado nuevo",
            },
          ],
          observations: [
            {
              observationType: "phq9-score",
              valueNum: 12,
              unit: "pts",
            },
            {
              observationType: "gad7-score",
              valueNum: 14,
              unit: "pts",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta psiquiatría",
            },
          ],
        },
        {
          appointmentReason: "Seguimiento psiquiatría - respuesta a SSRI",
          reasonForVisit:
            "Mejoría del 40% en síntomas ansiosos. Insomnio residual leve.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "TRASTORNO DE ANSIEDAD GENERALIZADA",
              description: "Trastorno de ansiedad generalizada en tratamiento",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            {
              observationType: "phq9-score",
              valueNum: 7,
              unit: "pts",
            },
            {
              observationType: "gad7-score",
              valueNum: 8,
              unit: "pts",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta psiquiatría de control",
            },
          ],
        },
      ],
    },
    {
      firstName: "Miguel Ángel",
      middleName: "",
      lastName1: "Torres",
      lastName2: "Ríos",
      birthDate: "1961-04-02",
      sexAtBirth: "H",
      genderIdentity: "M",
      countrySearch: "Colombia",
      municipalitySearch: "Bogotá",
      zoneSearch: "Urbano",
      encounters: [
        {
          appointmentReason: "Cardiología - post-infarto agudo de miocardio",
          reasonForVisit:
            "IAM STEMI hace 6 semanas. Asintomático actualmente. Rehabilitación cardiaca.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "INFARTO TRANSMURAL AGUDO",
              description: "Infarto agudo de miocardio reciente",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
            {
              cie10Search: "HIPERTENSION ESENCIAL",
              description: "Hipertensión arterial esencial",
              diagnosisTypeSearch: "Confirmado nuevo",
            },
            {
              cie10Search: "HIPERLIPIDEMIA MIXTA",
              description: "Hipercolesterolemia mixta",
              diagnosisTypeSearch: "Confirmado nuevo",
            },
          ],
          observations: [
            {
              observationType: "blood-pressure-systolic",
              valueNum: 128,
              unit: "mmHg",
            },
            {
              observationType: "blood-pressure-diastolic",
              valueNum: 78,
              unit: "mmHg",
            },
            {
              observationType: "heart-rate",
              valueNum: 68,
              unit: "bpm",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta cardiología",
            },
            {
              cupsSearch: "ELECTROCARDIOGRAMA",
              description: "ECG de reposo",
            },
          ],
        },
        {
          appointmentReason: "Seguimiento cardiología - ajuste medicación",
          reasonForVisit:
            "Sin angina. Tolerancia al ejercicio mejorada. LDL 78 mg/dL.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "INFARTO TRANSMURAL AGUDO",
              description: "IAM previo en rehabilitación",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            {
              observationType: "blood-pressure-systolic",
              valueNum: 122,
              unit: "mmHg",
            },
            {
              observationType: "blood-pressure-diastolic",
              valueNum: 76,
              unit: "mmHg",
            },
            {
              observationType: "heart-rate",
              valueNum: 64,
              unit: "bpm",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta cardiología de control",
            },
          ],
        },
      ],
    },
    {
      firstName: "Laura Cristina",
      middleName: "",
      lastName1: "Herrera",
      lastName2: "Bustamante",
      birthDate: "1994-12-08",
      sexAtBirth: "M",
      genderIdentity: "F",
      countrySearch: "Colombia",
      municipalitySearch: "Bogotá",
      zoneSearch: "Urbano",
      encounters: [
        {
          appointmentReason: "Dermatología - dermatitis eccematosa",
          reasonForVisit:
            "Lesiones eccematosas en pliegues flexurales de 2 meses. Prurito intenso.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "DERMATITIS ATOPICAS",
              description: "Dermatitis atópica moderada",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            {
              observationType: "scorad-score",
              valueNum: 35,
              unit: "pts",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta dermatología",
            },
            {
              cupsSearch: "BIOPSIA",
              description: "Biopsia de piel",
            },
          ],
        },
        {
          appointmentReason: "Dermatología - seguimiento biopsia",
          reasonForVisit:
            "Biopsia confirma dermatitis crónica. Mejoría parcial con corticoide tópico.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "DERMATITIS ATOPICAS",
              description: "Dermatitis atópica crónica",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            {
              observationType: "scorad-score",
              valueNum: 22,
              unit: "pts",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta dermatología de control",
            },
          ],
        },
      ],
    },
    {
      firstName: "Pedro Antonio",
      middleName: "",
      lastName1: "Díaz",
      lastName2: "Navarro",
      birthDate: "1973-07-25",
      sexAtBirth: "H",
      genderIdentity: "M",
      countrySearch: "Colombia",
      municipalitySearch: "Bogotá",
      zoneSearch: "Urbano",
      encounters: [
        {
          appointmentReason: "Gastroenterología - reflujo y dispepsia",
          reasonForVisit:
            "Pirosis postprandial de 4 meses. Regurgitación ácida nocturna.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "ENFERMEDAD DEL REFLUJO GASTROESOFAGICO",
              description: "Enfermedad por reflujo gastroesofágico",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
            {
              cie10Search: "GASTRITIS CRONICA SUPERFICIAL",
              description: "Gastritis crónica no especificada",
              diagnosisTypeSearch: "Confirmado nuevo",
            },
          ],
          observations: [
            {
              observationType: "weight",
              valueNum: 82,
              unit: "kg",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta gastroenterología",
            },
            {
              cupsSearch: "ENDOSCOPIA",
              description: "Endoscopia digestiva alta",
            },
          ],
        },
        {
          appointmentReason: "Gastroenterología - resultado endoscopia",
          reasonForVisit:
            "Endoscopia: esofagitis grado A de Los Ángeles. Helicobacter negativo.",
          encounterClassSearch: "Consulta externa",
          modalitySearch: "Intramural",
          finalidadSearch: "TRATAMIENTO",
          causeExternalSearch: "ENFERMEDAD GENERAL",
          condicionDestinoSearch: "DOMICILIO",
          status: "finished",
          diagnosis: [
            {
              cie10Search: "ENFERMEDAD DEL REFLUJO GASTROESOFAGICO",
              description: "ERGE con esofagitis grado A",
              diagnosisTypeSearch: "Impresión diagnóstica",
            },
          ],
          observations: [
            {
              observationType: "weight",
              valueNum: 81,
              unit: "kg",
            },
          ],
          procedures: [
            {
              cupsSearch: "CONSULTA DE PRIMERA VEZ POR MEDICINA",
              description: "Consulta gastroenterología de control",
            },
          ],
        },
      ],
    },
  ];
}

// ─── Data Creation Engine ───────────────────────────────────────────────────

interface SeedResult {
  allergiesCreated: number;
  appointmentsCreated: number;
  attachmentsCreated: number;
  billingItemsCreated: number;
  clinicalDocumentsCreated: number;
  consentsCreated: number;
  contactsCreated: number;
  coverageCreated: number;
  dataDisclosuresCreated: number;
  diagnosesCreated: number;
  diagnosticReportsCreated: number;
  encountersCreated: number;
  ihceBundlesCreated: number;
  incapacitiesCreated: number;
  interconsultationsCreated: number;
  medicationAdministrationsCreated: number;
  medicationsCreated: number;
  observationsCreated: number;
  patientsCreated: number;
  proceduresCreated: number;
  ripsExportsCreated: number;
  serviceRequestsCreated: number;
}

interface EncounterStats {
  appointments: number;
  attachments: number;
  clinicalDocuments: number;
  consents: number;
  dataDisclosures: number;
  diagnoses: number;
  diagnosticReports: number;
  encounters: number;
  ihceBundles: number;
  incapacities: number;
  interconsultations: number;
  medicationAdministrations: number;
  medications: number;
  observations: number;
  procedures: number;
  serviceRequests: number;
}

async function createPatientRecord(
  narrative: PatientNarrative,
  docType: string,
  docIndex: number
) {
  const client = getClient();
  const countryCode = await resolveCode("Pais", narrative.countrySearch);
  const municipalityCode = await resolveCode(
    "Municipio",
    narrative.municipalitySearch
  );
  const zoneCode = await resolveCode("ZonaVersion2", narrative.zoneSearch);

  const patientDocNum = String(1_050_000_000 + docIndex);
  const patient = await client.patients.create({
    primaryDocumentType: docType,
    primaryDocumentNumber: patientDocNum,
    firstName: narrative.firstName,
    middleName: narrative.middleName || null,
    lastName1: narrative.lastName1,
    lastName2: narrative.lastName2 || null,
    birthDate: new Date(narrative.birthDate),
    sexAtBirth: narrative.sexAtBirth,
    genderIdentity: narrative.genderIdentity || null,
    countryCode,
    municipalityCode,
    zoneCode,
  });

  log(
    "PATIENT",
    `${patient.firstName} ${patient.lastName1} (${patient.id.slice(0, 8)})`
  );
  return patient;
}

async function createAdministrativePatientData(
  patientId: string,
  narrative: PatientNarrative,
  facility: FacilityContext,
  docIndex: number
): Promise<{ contacts: number; coverage: number }> {
  const selectedPayer = facility.payers[docIndex % facility.payers.length];
  if (!selectedPayer) {
    throw new Error("No payer available for patient coverage.");
  }

  const coveragePlanCode = await getAnyEnabledCode("CoberturaPlan");
  const affiliateType = await getAnyEnabledCode("RIPSTipoUsuarioVersion2");

  await db.insert(patientIdentifier).values({
    id: crypto.randomUUID(),
    patientId,
    identifierSystem: "wellfit-mrn",
    identifierType: "MR",
    identifierValue: `WF-${String(docIndex + 1).padStart(6, "0")}`,
    isCurrent: true,
  });

  /*
   * El contacto propio del paciente es el que la bandeja de avisos usa
   * (enqueue prefiere "personal"); el de emergencia queda como respaldo
   * clínico con su responsable.
   */
  await db.insert(patientContact).values({
    id: crypto.randomUUID(),
    patientId,
    contactType: "personal",
    phone: `300555${String(2000 + docIndex).padStart(4, "0")}`,
    email: `paciente.${docIndex + 1}@wellfit.example`,
    address: `Calle ${5 + docIndex} # ${15 + docIndex}-25`,
    isPrimary: true,
  });

  await db.insert(patientContact).values({
    id: crypto.randomUUID(),
    patientId,
    contactType: "emergency",
    fullName: `${narrative.lastName1} ${docIndex % 2 === 0 ? "Gómez" : "López"}`,
    relationshipCode: docIndex % 2 === 0 ? "conyuge" : "familiar",
    phone: `300555${String(1000 + docIndex).padStart(4, "0")}`,
    email: `contacto.${docIndex + 1}@wellfit.example`,
    address: `Carrera ${10 + docIndex} # ${20 + docIndex}-35`,
    isPrimary: false,
  });

  await db.insert(coverage).values({
    id: crypto.randomUUID(),
    patientId,
    payerId: selectedPayer.id,
    affiliateType,
    coveragePlanCode,
    policyNumber: `POL-WF-${selectedPayer.code}-${String(docIndex + 1).padStart(4, "0")}`,
    effectiveFrom: new Date("2024-01-01T00:00:00-05:00"),
  });

  return { contacts: 2, coverage: 1 };
}

async function createAllergyIfAsthma(
  patientId: string,
  narrative: PatientNarrative
) {
  const hasAsthma = narrative.encounters.some((e) =>
    e.diagnosis.some((d) => d.description.toLowerCase().includes("asma"))
  );

  if (!hasAsthma) {
    return false;
  }

  const client = getClient();
  await client.clinicalRecords.createAllergy({
    patientId,
    substanceCode: await getAnyEnabledCode("CIE10"),
    codeSystem: "CIE10",
    status: "active",
    criticality: "high",
    reactionText: "Broncoespasmo ante exposición a ácaros del polvo",
    recordedAt: new Date(),
    recordedBy: SEED_USER.id,
  });
  return true;
}

async function resolveEncounterCodes(encNarrative: EncounterNarrative) {
  const encounterClass = await resolveCode(
    "GrupoServicios",
    encNarrative.encounterClassSearch
  );
  const modality = await resolveCode(
    "ModalidadAtencion",
    encNarrative.modalitySearch
  );
  const finalidad = encNarrative.finalidadSearch
    ? await resolveCode(
        "RIPSFinalidadConsultaVersion2",
        encNarrative.finalidadSearch
      )
    : null;
  const causaExterna = encNarrative.causeExternalSearch
    ? await resolveCode(
        "RIPSCausaExternaVersion2",
        encNarrative.causeExternalSearch
      )
    : null;
  const condicionDestino = encNarrative.condicionDestinoSearch
    ? await resolveCode(
        "CondicionyDestinoUsuarioEgreso",
        encNarrative.condicionDestinoSearch
      )
    : null;

  return {
    encounterClass,
    modality,
    finalidad,
    causaExterna,
    condicionDestino,
  };
}

async function createEncounterBundle(
  patientId: string,
  encNarrative: EncounterNarrative,
  facility: FacilityContext,
  practitioner: { id: string },
  scheduledAt: Date,
  encounterIndex: number,
  docIndex: number
): Promise<{ stats: EncounterStats; diagnosisIds: string[] }> {
  const client = getClient();
  const stats: EncounterStats = {
    appointments: 0,
    attachments: 0,
    clinicalDocuments: 0,
    consents: 0,
    dataDisclosures: 0,
    diagnoses: 0,
    diagnosticReports: 0,
    encounters: 0,
    ihceBundles: 0,
    incapacities: 0,
    interconsultations: 0,
    medicationAdministrations: 0,
    medications: 0,
    observations: 0,
    procedures: 0,
    serviceRequests: 0,
  };

  await client.appointments.create({
    patientId,
    practitionerId: practitioner.id,
    siteId: facility.siteId,
    serviceUnitId: facility.serviceUnitId,
    scheduledAt,
    durationMinutes: 30,
    reason: encNarrative.appointmentReason,
    notes: encNarrative.notes || null,
    // Historical narrative data: bypasses the past-date hard-block (the seed
    // user holds security_admin → appointments.override) and is audited.
    override: true,
    overrideReason: "Seed histórico",
  });
  stats.appointments++;

  const codes = await resolveEncounterCodes(encNarrative);
  const startedAt = new Date(scheduledAt.getTime() + 15 * 60_000);
  const endedAt = new Date(startedAt.getTime() + 30 * 60_000);

  const encounter = await client.encounters.create({
    patientId,
    siteId: facility.siteId,
    serviceUnitId: facility.serviceUnitId,
    encounterClass: codes.encounterClass,
    careModality: codes.modality,
    reasonForVisit: encNarrative.reasonForVisit,
    startedAt,
    status: "in-progress",
    finalidadConsultaCode: codes.finalidad,
    causeExternalCode: codes.causaExterna,
    condicionDestinoCode: codes.condicionDestino,
    modalidadAtencionCode: codes.modality,
  });
  stats.encounters++;

  await client.encounters.close({
    id: encounter.id,
    endedAt,
    status: encNarrative.status,
  });

  const diagnosisIds: string[] = [];
  for (const diag of encNarrative.diagnosis) {
    const cie10Code = await resolveCode("CIE10", diag.cie10Search);
    const diagType = await resolveCode(
      "RIPSTipoDiagnosticoPrincipalVersion2",
      diag.diagnosisTypeSearch
    );
    const created = await client.clinicalRecords.createDiagnosis({
      encounterId: encounter.id,
      code: cie10Code,
      codeSystem: "CIE10",
      description: diag.description,
      diagnosisType: diagType,
      certainty: "confirmed",
      rank: diagnosisIds.length + 1,
    });
    diagnosisIds.push(created.id);
    stats.diagnoses++;
  }

  for (const obs of encNarrative.observations) {
    await client.clinicalRecords.createObservation({
      patientId,
      encounterId: encounter.id,
      observationType: obs.observationType,
      code: obs.codeSearch || obs.observationType,
      codeSystem: "LOINC",
      valueNum: obs.valueNum ?? null,
      valueText: obs.valueText ?? String(obs.valueNum ?? ""),
      valueUnit: obs.unit || null,
      observedAt: startedAt,
      status: "final",
    });
    stats.observations++;
  }

  for (const proc of encNarrative.procedures) {
    const cupsCode = await resolveCode("CUPSRips", proc.cupsSearch);
    await client.clinicalRecords.createProcedure({
      patientId,
      encounterId: encounter.id,
      cupsCode,
      description: proc.description,
      status: "completed",
      performedAt: startedAt,
      performerId: practitioner.id,
    });
    stats.procedures++;
  }

  if (encounterIndex === 0 || encounterIndex === 1) {
    const medication = await createMedicationForEncounter(
      patientId,
      encounter.id,
      practitioner.id,
      diagnosisIds,
      encNarrative,
      startedAt,
      docIndex,
      encounterIndex
    );
    stats.medications++;
    if (encounterIndex === 0) {
      await client.medicationOrders.createAdministration({
        medicationOrderId: medication.id,
        administeredAt: new Date(startedAt.getTime() + 10 * 60_000),
        administeredBy: practitioner.id,
        doseAdministered:
          `${medication.dose} ${medication.doseUnit ?? ""}`.trim(),
        status: "completed",
      });
      stats.medicationAdministrations++;
    }
  }

  const enrichedStats = await createRegulatoryAndClinicalArtifacts(
    patientId,
    encounter.id,
    facility,
    practitioner.id,
    encNarrative,
    startedAt,
    docIndex,
    encounterIndex
  );

  stats.attachments += enrichedStats.attachments;
  stats.clinicalDocuments += enrichedStats.clinicalDocuments;
  stats.consents += enrichedStats.consents;
  stats.dataDisclosures += enrichedStats.dataDisclosures;
  stats.diagnosticReports += enrichedStats.diagnosticReports;
  stats.ihceBundles += enrichedStats.ihceBundles;
  stats.incapacities += enrichedStats.incapacities;
  stats.interconsultations += enrichedStats.interconsultations;
  stats.serviceRequests += enrichedStats.serviceRequests;

  return { stats, diagnosisIds };
}

function createMedicationForEncounter(
  patientId: string,
  encounterId: string,
  prescriberId: string,
  diagnosisIds: string[],
  encNarrative: EncounterNarrative,
  startedAt: Date,
  docIndex: number,
  encounterIndex: number
): Promise<{
  dose: string;
  doseUnit: string | null;
  id: string;
}> {
  const client = getClient();
  const medNames = [
    {
      generic: "Metformina",
      concentration: "500 mg",
      dose: "1",
      unit: "tableta",
      route: "oral",
      freq: "Cada 12 horas",
      dur: "90 días",
      qty: "180",
    },
    {
      generic: "Losartán",
      concentration: "50 mg",
      dose: "1",
      unit: "tableta",
      route: "oral",
      freq: "Cada 24 horas",
      dur: "90 días",
      qty: "90",
    },
    {
      generic: "Salbutamol",
      concentration: "100 mcg",
      dose: "2",
      unit: "inhalación",
      route: "inhalatoria",
      freq: "Cada 8 horas PRN",
      dur: "30 días",
      qty: "1 inhalador",
    },
    {
      generic: "Ácido fólico",
      concentration: "5 mg",
      dose: "1",
      unit: "tableta",
      route: "oral",
      freq: "Cada 24 horas",
      dur: "90 días",
      qty: "90",
    },
    {
      generic: "Omeprazol",
      concentration: "20 mg",
      dose: "1",
      unit: "cápsula",
      route: "oral",
      freq: "30 min antes del desayuno",
      dur: "60 días",
      qty: "60",
    },
  ];

  const medIndex = (docIndex + encounterIndex) % medNames.length;
  const selectedMed = medNames[medIndex];
  if (!selectedMed) {
    throw new Error("Invalid medication selection index.");
  }

  const primaryDiagnosis = encNarrative.diagnosis[0];

  return client.medicationOrders.create({
    patientId,
    encounterId,
    prescriberId,
    diagnosisId: diagnosisIds[0] ?? null,
    genericName: selectedMed.generic,
    concentration: selectedMed.concentration,
    dosageForm: "Tableta",
    dose: selectedMed.dose,
    doseUnit: selectedMed.unit,
    routeCode: selectedMed.route,
    frequencyText: selectedMed.freq,
    durationText: selectedMed.dur,
    quantityTotal: selectedMed.qty,
    indications: primaryDiagnosis?.description ?? null,
    status: "active",
    signedAt: startedAt,
  });
}

type ArtifactStats = Pick<
  EncounterStats,
  | "attachments"
  | "clinicalDocuments"
  | "consents"
  | "dataDisclosures"
  | "diagnosticReports"
  | "ihceBundles"
  | "incapacities"
  | "interconsultations"
  | "serviceRequests"
>;

function createEmptyArtifactStats(): ArtifactStats {
  return {
    attachments: 0,
    clinicalDocuments: 0,
    consents: 0,
    dataDisclosures: 0,
    diagnosticReports: 0,
    ihceBundles: 0,
    incapacities: 0,
    interconsultations: 0,
    serviceRequests: 0,
  };
}

async function createRegulatoryAndClinicalArtifacts(
  patientId: string,
  encounterId: string,
  facility: FacilityContext,
  practitionerId: string,
  encNarrative: EncounterNarrative,
  startedAt: Date,
  docIndex: number,
  encounterIndex: number
): Promise<ArtifactStats> {
  const stats = createEmptyArtifactStats();
  const document = await createClinicalDocumentForEncounter(
    patientId,
    encounterId,
    practitionerId,
    encNarrative,
    encounterIndex
  );
  stats.clinicalDocuments++;

  if (encounterIndex === 0) {
    const consentStats = await createConsentArtifacts(
      patientId,
      encounterId,
      encNarrative,
      startedAt
    );
    stats.consents += consentStats.consents;
    stats.dataDisclosures += consentStats.dataDisclosures;
  }

  const serviceStats = await createServiceRequestArtifacts(
    patientId,
    encounterId,
    facility,
    practitionerId,
    encNarrative,
    startedAt,
    docIndex,
    encounterIndex
  );
  stats.serviceRequests += serviceStats.serviceRequests;
  stats.diagnosticReports += serviceStats.diagnosticReports;
  stats.attachments += serviceStats.attachments;

  stats.interconsultations += await createInterconsultationIfNeeded(
    encounterId,
    practitionerId,
    document.id,
    encNarrative,
    startedAt,
    encounterIndex
  );
  stats.incapacities += await createIncapacityIfNeeded(
    patientId,
    encounterId,
    practitionerId,
    encNarrative,
    startedAt
  );
  stats.ihceBundles += await createIhceBundle(
    patientId,
    encounterId,
    document.id,
    encNarrative,
    startedAt,
    docIndex,
    encounterIndex
  );

  return stats;
}

async function createClinicalDocumentForEncounter(
  patientId: string,
  encounterId: string,
  practitionerId: string,
  encNarrative: EncounterNarrative,
  encounterIndex: number
): Promise<{ id: string }> {
  const client = getClient();
  const primaryDiagnosis = encNarrative.diagnosis[0];
  const documentText = [
    `Motivo de consulta: ${encNarrative.reasonForVisit}`,
    `Diagnóstico principal: ${primaryDiagnosis?.description ?? "Sin diagnóstico principal"}`,
    `Plan: continuar manejo integral y seguimiento por ${encNarrative.appointmentReason.toLowerCase()}.`,
  ].join("\n");

  const document = await client.clinicalDocuments.create({
    patientId,
    encounterId,
    authorPractitionerId: practitionerId,
    documentType: encounterIndex === 0 ? "historia_clinica" : "nota_evolucion",
    payloadJson: {
      source: "seed",
      reasonForVisit: encNarrative.reasonForVisit,
      diagnoses: encNarrative.diagnosis.map((diag) => diag.description),
      observations: encNarrative.observations.map((obs) => ({
        type: obs.observationType,
        value: obs.valueText ?? obs.valueNum,
        unit: obs.unit ?? null,
      })),
      plan: encNarrative.procedures.map((proc) => proc.description),
    },
    sections: [
      {
        sectionCode: "subjective",
        sectionOrder: 1,
        sectionPayloadJson: {
          reasonForVisit: encNarrative.reasonForVisit,
          notes: encNarrative.notes ?? null,
        },
      },
      {
        sectionCode: "assessment-plan",
        sectionOrder: 2,
        sectionPayloadJson: {
          diagnoses: encNarrative.diagnosis.map((diag) => diag.description),
          procedures: encNarrative.procedures.map((proc) => proc.description),
        },
      },
    ],
    textRendered: documentText,
  });

  if (encounterIndex !== 1) {
    await client.clinicalDocuments.sign({ id: document.id });
  }

  return document;
}

async function createConsentArtifacts(
  patientId: string,
  encounterId: string,
  encNarrative: EncounterNarrative,
  startedAt: Date
): Promise<Pick<ArtifactStats, "consents" | "dataDisclosures">> {
  const client = getClient();
  await client.consents.createConsent({
    patientId,
    encounterId,
    consentType: "atencion_integral_ambulatoria",
    procedureCode: encNarrative.procedures[0]
      ? await resolveCode("CUPSRips", encNarrative.procedures[0].cupsSearch)
      : null,
    decision: "granted",
    grantedByPersonName: "Paciente",
    representativeRelationship: null,
    signedAt: new Date(startedAt.getTime() - 15 * 60_000),
    expiresAt: new Date(startedAt.getTime() + 365 * 24 * 60 * 60_000),
  });

  await client.consents.createDataDisclosure({
    patientId,
    thirdPartyName: "Entidad responsable de pago",
    purposeCode: "facturacion-y-auditoria-medica",
    scopeJson: {
      data: ["identificacion", "diagnosticos", "procedimientos", "ordenes"],
      source: "seed",
    },
    grantedAt: new Date(startedAt.getTime() - 10 * 60_000),
    expiresAt: new Date(startedAt.getTime() + 365 * 24 * 60 * 60_000),
    legalBasis: "consentimiento",
  });

  return { consents: 1, dataDisclosures: 1 };
}

async function createServiceRequestArtifacts(
  patientId: string,
  encounterId: string,
  facility: FacilityContext,
  practitionerId: string,
  encNarrative: EncounterNarrative,
  startedAt: Date,
  docIndex: number,
  encounterIndex: number
): Promise<
  Pick<ArtifactStats, "attachments" | "diagnosticReports" | "serviceRequests">
> {
  if (encNarrative.procedures.length <= 1 && encounterIndex !== 1) {
    return { attachments: 0, diagnosticReports: 0, serviceRequests: 0 };
  }

  const client = getClient();
  const primaryDiagnosis = encNarrative.diagnosis[0];
  const requestCode = await resolveCode(
    "CUPSRips",
    encNarrative.procedures.at(-1)?.cupsSearch ?? "LABORATORIO"
  );
  const serviceRequest = await client.serviceRequests.create({
    patientId,
    encounterId,
    requestType: encounterIndex % 2 === 0 ? "laboratory" : "imaging",
    requestCode,
    priority: encounterIndex === 0 ? "routine" : "preferential",
    requestedBy: practitionerId,
    requestedAt: new Date(startedAt.getTime() + 20 * 60_000),
    status: "completed",
  });

  await client.serviceRequests.createReport({
    requestId: serviceRequest.id,
    encounterId,
    reportType: serviceRequest.requestType,
    issuedAt: new Date(startedAt.getTime() + 48 * 60 * 60_000),
    conclusionText:
      primaryDiagnosis?.description ??
      "Resultado compatible con el contexto clínico registrado.",
    performerOrgId: facility.organizationId,
    status: "final",
  });

  await createAttachment(
    serviceRequest.id,
    "service_request",
    `Soporte ${serviceRequest.requestType} ${docIndex + 1}-${encounterIndex + 1}`,
    "diagnostic-result",
    new Date(startedAt.getTime() + 49 * 60 * 60_000)
  );

  return { attachments: 1, diagnosticReports: 1, serviceRequests: 1 };
}

function getRequestedSpecialty(
  encNarrative: EncounterNarrative
): string | null {
  const clinicalText =
    `${encNarrative.appointmentReason} ${encNarrative.reasonForVisit}`.toLowerCase();
  if (clinicalText.includes("prenatal")) {
    return "Ginecología y Obstetricia";
  }
  if (clinicalText.includes("asma")) {
    return "Neumología";
  }
  if (clinicalText.includes("cardiología")) {
    return "Cardiología";
  }
  if (clinicalText.includes("dermatología")) {
    return "Dermatología";
  }
  return null;
}

async function createInterconsultationIfNeeded(
  encounterId: string,
  practitionerId: string,
  documentId: string,
  encNarrative: EncounterNarrative,
  startedAt: Date,
  encounterIndex: number
): Promise<number> {
  const specialty = getRequestedSpecialty(encNarrative);
  if (!specialty) {
    return 0;
  }

  const client = getClient();
  const interconsultation = await client.interconsultations.create({
    encounterId,
    requestedSpecialty: specialty,
    requestedBy: practitionerId,
    requestedAt: new Date(startedAt.getTime() + 25 * 60_000),
    reasonText: `Valoración complementaria por ${specialty}: ${encNarrative.reasonForVisit}`,
    status: encounterIndex === 0 ? "requested" : "completed",
  });

  if (encounterIndex !== 0) {
    await client.interconsultations.respond({
      id: interconsultation.id,
      responseDocumentId: documentId,
      status: "completed",
    });
  }

  return 1;
}

async function createIncapacityIfNeeded(
  patientId: string,
  encounterId: string,
  practitionerId: string,
  encNarrative: EncounterNarrative,
  startedAt: Date
): Promise<number> {
  const clinicalText =
    `${encNarrative.appointmentReason} ${encNarrative.reasonForVisit}`.toLowerCase();
  if (
    !(clinicalText.includes("dolor lumbar") || clinicalText.includes("crisis"))
  ) {
    return 0;
  }

  const client = getClient();
  await client.incapacityCertificates.create({
    patientId,
    encounterId,
    issuedBy: practitionerId,
    issuedAt: new Date(startedAt.getTime() + 35 * 60_000),
    startDate: startedAt,
    endDate: new Date(startedAt.getTime() + 3 * 24 * 60 * 60_000),
    conceptText: `Incapacidad temporal por ${encNarrative.appointmentReason.toLowerCase()}.`,
    destinationEntity: "Empleador / Entidad responsable de pago",
    signedAt: new Date(startedAt.getTime() + 36 * 60_000),
  });

  return 1;
}

async function createIhceBundle(
  patientId: string,
  encounterId: string,
  documentId: string,
  encNarrative: EncounterNarrative,
  startedAt: Date,
  docIndex: number,
  encounterIndex: number
): Promise<number> {
  const client = getClient();
  await client.ihceBundles.create({
    encounterId,
    bundleType: "RDA",
    bundleJson: {
      source: "seed",
      patientId,
      encounterId,
      documentId,
      diagnoses: encNarrative.diagnosis.map((diag) => diag.description),
    },
    generatedAt: new Date(startedAt.getTime() + 60 * 60_000),
    sentAt:
      encounterIndex % 2 === 0
        ? new Date(startedAt.getTime() + 65 * 60_000)
        : null,
    responseCode: encounterIndex % 2 === 0 ? "ACK" : null,
    vidaCode: `VIDA-${docIndex + 1}-${encounterIndex + 1}`,
    status: encounterIndex % 2 === 0 ? "sent" : "generated",
  });

  return 1;
}

async function createAttachment(
  linkedEntityId: string,
  linkedEntityType: string,
  title: string,
  classification: string,
  capturedAt: Date
) {
  const client = getClient();
  const storageLocator = `seed://${linkedEntityType}/${linkedEntityId}/${title}`;
  const binary = await client.attachments.createBinaryObject({
    storageLocator,
    mimeType: "application/pdf",
    sizeBytes: 24_576 + title.length,
    hashSha256: await hashText(storageLocator),
    encryptedKeyRef: `seed-key-${await hashText(`${storageLocator}:key`)}`,
    retentionClass: "clinical-record",
  });

  return client.attachments.createLink({
    binaryId: binary.id,
    linkedEntityType,
    linkedEntityId,
    title,
    classification,
    capturedAt,
  });
}

async function createPatientData(
  narrative: PatientNarrative,
  facility: FacilityContext,
  docIndex: number
): Promise<{
  patientId: string;
  stats: Partial<SeedResult>;
}> {
  const docType = await getAnyEnabledCode("TipoIdPISIS");
  const patient = await createPatientRecord(narrative, docType, docIndex);

  const stats: Partial<SeedResult> = {
    patientsCreated: 1,
    allergiesCreated: 0,
    appointmentsCreated: 0,
    attachmentsCreated: 0,
    clinicalDocumentsCreated: 0,
    consentsCreated: 0,
    contactsCreated: 0,
    coverageCreated: 0,
    dataDisclosuresCreated: 0,
    encountersCreated: 0,
    diagnosesCreated: 0,
    diagnosticReportsCreated: 0,
    ihceBundlesCreated: 0,
    incapacitiesCreated: 0,
    interconsultationsCreated: 0,
    medicationAdministrationsCreated: 0,
    observationsCreated: 0,
    proceduresCreated: 0,
    medicationsCreated: 0,
    ripsExportsCreated: 0,
    serviceRequestsCreated: 0,
  };

  const administrativeData = await createAdministrativePatientData(
    patient.id,
    narrative,
    facility,
    docIndex
  );
  stats.contactsCreated = administrativeData.contacts;
  stats.coverageCreated = administrativeData.coverage;

  const hasAllergy = await createAllergyIfAsthma(patient.id, narrative);
  if (hasAllergy) {
    stats.allergiesCreated = 1;
  }

  for (const [encounterIndex, encNarrative] of narrative.encounters.entries()) {
    const practitioner =
      facility.practitioners[
        (docIndex + encounterIndex) % facility.practitioners.length
      ];
    if (!practitioner) {
      throw new Error("No practitioner available for encounter.");
    }

    const scheduledAt = new Date(
      Date.now() -
        (narrative.encounters.length - encounterIndex) *
          30 *
          24 *
          60 *
          60 *
          1000
    );

    const bundle = await createEncounterBundle(
      patient.id,
      encNarrative,
      facility,
      practitioner,
      scheduledAt,
      encounterIndex,
      docIndex
    );

    stats.appointmentsCreated =
      (stats.appointmentsCreated ?? 0) + bundle.stats.appointments;
    stats.encountersCreated =
      (stats.encountersCreated ?? 0) + bundle.stats.encounters;
    stats.diagnosesCreated =
      (stats.diagnosesCreated ?? 0) + bundle.stats.diagnoses;
    stats.observationsCreated =
      (stats.observationsCreated ?? 0) + bundle.stats.observations;
    stats.proceduresCreated =
      (stats.proceduresCreated ?? 0) + bundle.stats.procedures;
    stats.medicationsCreated =
      (stats.medicationsCreated ?? 0) + bundle.stats.medications;
    stats.medicationAdministrationsCreated =
      (stats.medicationAdministrationsCreated ?? 0) +
      bundle.stats.medicationAdministrations;
    stats.clinicalDocumentsCreated =
      (stats.clinicalDocumentsCreated ?? 0) + bundle.stats.clinicalDocuments;
    stats.consentsCreated =
      (stats.consentsCreated ?? 0) + bundle.stats.consents;
    stats.dataDisclosuresCreated =
      (stats.dataDisclosuresCreated ?? 0) + bundle.stats.dataDisclosures;
    stats.serviceRequestsCreated =
      (stats.serviceRequestsCreated ?? 0) + bundle.stats.serviceRequests;
    stats.diagnosticReportsCreated =
      (stats.diagnosticReportsCreated ?? 0) + bundle.stats.diagnosticReports;
    stats.interconsultationsCreated =
      (stats.interconsultationsCreated ?? 0) + bundle.stats.interconsultations;
    stats.incapacitiesCreated =
      (stats.incapacitiesCreated ?? 0) + bundle.stats.incapacities;
    stats.attachmentsCreated =
      (stats.attachmentsCreated ?? 0) + bundle.stats.attachments;
    stats.ihceBundlesCreated =
      (stats.ihceBundlesCreated ?? 0) + bundle.stats.ihceBundles;
  }

  return { patientId: patient.id, stats };
}

async function createRipsExportsForPayers(
  facility: FacilityContext,
  totals: SeedResult
): Promise<number> {
  const client = getClient();
  const periodTo = new Date();
  const periodFrom = new Date(periodTo.getTime() - 90 * 24 * 60 * 60_000);
  let created = 0;

  for (const [index, selectedPayer] of facility.payers.entries()) {
    await client.ripsExports.create({
      payerId: selectedPayer.id,
      periodFrom,
      periodTo,
      generatedAt: new Date(periodTo.getTime() + index * 60_000),
      status: index === 0 ? "validated" : "draft",
      payloadJson: {
        source: "seed",
        payerCode: selectedPayer.code,
        period: {
          from: periodFrom.toISOString(),
          to: periodTo.toISOString(),
        },
        totals: {
          patients: totals.patientsCreated,
          encounters: totals.encountersCreated,
          diagnoses: totals.diagnosesCreated,
          procedures: totals.proceduresCreated,
          serviceRequests: totals.serviceRequestsCreated,
        },
      },
      validationResultJson:
        index === 0
          ? {
              status: "ok",
              warnings: [],
              source: "seed",
            }
          : null,
    });
    created++;
  }

  return created;
}

function createEmptySeedResult(): SeedResult {
  return {
    allergiesCreated: 0,
    appointmentsCreated: 0,
    attachmentsCreated: 0,
    clinicalDocumentsCreated: 0,
    consentsCreated: 0,
    contactsCreated: 0,
    coverageCreated: 0,
    dataDisclosuresCreated: 0,
    diagnosesCreated: 0,
    diagnosticReportsCreated: 0,
    encountersCreated: 0,
    ihceBundlesCreated: 0,
    incapacitiesCreated: 0,
    interconsultationsCreated: 0,
    medicationAdministrationsCreated: 0,
    medicationsCreated: 0,
    observationsCreated: 0,
    patientsCreated: 0,
    proceduresCreated: 0,
    billingItemsCreated: 0,
    ripsExportsCreated: 0,
    serviceRequestsCreated: 0,
  };
}

function addSeedStats(totals: SeedResult, stats: Partial<SeedResult>): void {
  totals.patientsCreated += stats.patientsCreated ?? 0;
  totals.appointmentsCreated += stats.appointmentsCreated ?? 0;
  totals.encountersCreated += stats.encountersCreated ?? 0;
  totals.diagnosesCreated += stats.diagnosesCreated ?? 0;
  totals.observationsCreated += stats.observationsCreated ?? 0;
  totals.proceduresCreated += stats.proceduresCreated ?? 0;
  totals.medicationsCreated += stats.medicationsCreated ?? 0;
  totals.medicationAdministrationsCreated +=
    stats.medicationAdministrationsCreated ?? 0;
  totals.allergiesCreated += stats.allergiesCreated ?? 0;
  totals.contactsCreated += stats.contactsCreated ?? 0;
  totals.coverageCreated += stats.coverageCreated ?? 0;
  totals.clinicalDocumentsCreated += stats.clinicalDocumentsCreated ?? 0;
  totals.consentsCreated += stats.consentsCreated ?? 0;
  totals.dataDisclosuresCreated += stats.dataDisclosuresCreated ?? 0;
  totals.serviceRequestsCreated += stats.serviceRequestsCreated ?? 0;
  totals.diagnosticReportsCreated += stats.diagnosticReportsCreated ?? 0;
  totals.interconsultationsCreated += stats.interconsultationsCreated ?? 0;
  totals.incapacitiesCreated += stats.incapacitiesCreated ?? 0;
  totals.attachmentsCreated += stats.attachmentsCreated ?? 0;
  totals.ihceBundlesCreated += stats.ihceBundlesCreated ?? 0;
}

async function seedBillingItems(): Promise<number> {
  const finishedEncounters = await db
    .select({ id: encounter.id, patientId: encounter.patientId })
    .from(encounter)
    .where(eq(encounter.status, "finished"));

  if (finishedEncounters.length === 0) {
    return 0;
  }

  let count = 0;

  for (const enc of finishedEncounters) {
    const [cov] = await db
      .select({ payerId: coverage.payerId })
      .from(coverage)
      .where(eq(coverage.patientId, enc.patientId))
      .limit(1);

    if (!cov) {
      continue;
    }

    const procedures = await db
      .select()
      .from(procedureRecord)
      .where(eq(procedureRecord.encounterId, enc.id));

    for (const proc of procedures) {
      const value = proc.cupsCode.startsWith("89") ? "50000" : "30000";
      await db.insert(billingItem).values({
        id: crypto.randomUUID(),
        encounterId: enc.id,
        payerId: cov.payerId,
        serviceType: proc.cupsCode.startsWith("89")
          ? "consulta"
          : "procedimiento",
        serviceCode: proc.cupsCode,
        serviceId: proc.id,
        description: proc.description,
        quantity: 1,
        unitValue: value,
        totalValue: value,
        createdAt: new Date(),
      });
      count++;
    }

    const medications = await db
      .select()
      .from(medicationOrder)
      .where(eq(medicationOrder.encounterId, enc.id));

    for (const med of medications) {
      const value = "15000";
      await db.insert(billingItem).values({
        id: crypto.randomUUID(),
        encounterId: enc.id,
        payerId: cov.payerId,
        serviceType: "medicamento",
        serviceCode: med.atcCode ?? "000000",
        serviceId: med.id,
        description: med.genericName,
        quantity: Number(med.quantityTotal) || 1,
        unitValue: value,
        totalValue: String(Number(value) * (Number(med.quantityTotal) || 1)),
        createdAt: new Date(),
      });
      count++;
    }

    const requests = await db
      .select()
      .from(serviceRequest)
      .where(eq(serviceRequest.encounterId, enc.id));

    for (const req of requests) {
      const value = "25000";
      await db.insert(billingItem).values({
        id: crypto.randomUUID(),
        encounterId: enc.id,
        payerId: cov.payerId,
        serviceType: "otro_servicio",
        serviceCode: req.requestCode,
        serviceId: req.id,
        description: null,
        quantity: 1,
        unitValue: value,
        totalValue: value,
        createdAt: new Date(),
      });
      count++;
    }
  }

  log("BILLING", `Created ${count} billing items`);
  return count;
}

// ─── Appointment Engine Seed ────────────────────────────────────────────────

/** Next `weekday` (JS `getDay()` convention) at `hour` local (Colombia). */
function nextWeekdayAt(weekday: number, hour: number): Date {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const delta = (weekday - date.getDay() + 7) % 7 || 7;
  date.setDate(date.getDate() + delta);
  date.setHours(hour, 0, 0, 0);
  return date;
}

async function createSchedulingData(facility: FacilityContext): Promise<void> {
  log("SCHEDULING", "Creating appointment types, schedules and blocks...");
  const client = getClient();

  const types = [
    { name: "Consulta nueva", defaultDurationMinutes: 30, color: "#3b82f6" },
    { name: "Control", defaultDurationMinutes: 20, color: "#22c55e" },
    { name: "Procedimiento", defaultDurationMinutes: 45, color: "#f59e0b" },
    { name: "Urgencia", defaultDurationMinutes: 15, color: "#ef4444" },
  ];
  for (const type of types) {
    await client.scheduling.types.create(type);
  }
  log("SCHEDULING", `Appointment types: ${types.length}`);

  // Weekly templates: Mon–Fri 08:00–12:00 and 14:00–18:00 for the first
  // practitioners, con especialidad, modalidad y buffer (p. ej. 10 min de
  // preparación en la jornada de la tarde) para la demo del calendario.
  const SPECIALTY_CODES: Record<string, string> = {
    "Medicina Interna": "MEDINT",
    Cardiología: "CARDIO",
    Pediatría: "PEDIAT",
    Dermatología: "DERMAT",
    "Medicina General": "MEDGEN",
    Psiquiatría: "PSIQUI",
    Gastroenterología: "GASTRO",
    "Ginecología y Obstetricia": "GINOBS",
  };
  const weekdays = [1, 2, 3, 4, 5];
  const shifts: Array<{
    bufferMinutes: number;
    endMinute: number;
    modality: "presencial" | "telemedicina" | "domiciliaria";
    startMinute: number;
  }> = [
    {
      bufferMinutes: 0,
      endMinute: 720,
      modality: "presencial",
      startMinute: 480, // 08:00–12:00
    },
    {
      bufferMinutes: 10,
      endMinute: 1020,
      modality: "presencial",
      startMinute: 840, // 14:00–18:00
    },
  ];
  let scheduleCount = 0;
  for (const practitioner of facility.practitioners.slice(0, 4)) {
    const specialtyCode = SPECIALTY_CODES[practitioner.specialty] ?? null;
    for (const [shiftIndex, shift] of shifts.entries()) {
      // Una parrilla de telemedicina para el segundo profesional (demo de filtros).
      const modality =
        practitioner.specialty === "Cardiología" && shiftIndex === 1
          ? "telemedicina"
          : shift.modality;
      for (const weekday of weekdays) {
        await client.scheduling.schedules.create({
          practitionerId: practitioner.id,
          siteId: facility.siteId,
          serviceUnitId: facility.serviceUnitId,
          specialtyCode,
          specialtyName: practitioner.specialty,
          modality,
          weekday,
          startMinute: shift.startMinute,
          endMinute: shift.endMinute,
          slotMinutes: 30,
          bufferMinutes: shift.bufferMinutes,
        });
        scheduleCount++;
      }
    }
  }
  log(
    "SCHEDULING",
    `Weekly schedules: ${scheduleCount} rows (4 practitioners, Mon–Fri, 2 turnos)`
  );

  const demoPractitioner = facility.practitioners[0];
  if (demoPractitioner) {
    /*
     * Domingo a propósito: entre semana colisionaría con las citas demo, y
     * desde el Lote 4 el `override` ya no permite reservar sobre un bloqueo
     * (política de sobrecupo: no sobre bloqueo).
     */
    const sunday = nextWeekdayAt(0, 9); // próximo domingo 09:00
    await client.scheduling.blocks.create({
      siteId: facility.siteId,
      practitionerId: demoPractitioner.id,
      startsAt: sunday,
      endsAt: new Date(sunday.getTime() + 90 * 60_000),
      reason: "Reunión clínica (demo)",
    });
    log("SCHEDULING", `Demo block for ${demoPractitioner.fullName}`);
  }
}

/**
 * Citas futuras para la demo de inversores: pueblan el calendario día/semana y
 * la consola de admisión con actividad real de los próximos días hábiles.
 * Se crean vía `appointments.create` con `override: true` (auditado) porque
 * reproducen una agenda ya consolidada.
 */
/**
 * Demo de la bandeja de avisos: encola el recordatorio de la próxima cita
 * futura de la sede (queda `pending` — sin proveedor de transporte, el
 * mostrador la llama desde /appointments/avisos). Nunca tumba el seed.
 */
async function enqueueDemoNotification(
  facility: FacilityContext,
  fallbackId: string | null
): Promise<void> {
  /*
   * La PRIMERA cita futura de la sede (ordenada asc): una cita de hoy ya
   * pasada produciría planReminder → null y dejaría la bandeja vacía.
   */
  const futureIds = await db
    .select({ id: appointment.id })
    .from(appointment)
    .where(
      and(
        eq(appointment.siteId, facility.siteId),
        gte(appointment.scheduledAt, new Date()),
        inArray(appointment.status, ["scheduled", "confirmed"])
      )
    )
    .orderBy(asc(appointment.scheduledAt))
    .limit(1);
  const demoAppointmentId = futureIds.at(0)?.id ?? fallbackId;
  if (!demoAppointmentId) {
    return;
  }
  const enqueued = await enqueueNotificationSafe(createSeedContext(db), {
    appointmentId: demoAppointmentId,
    kind: "appointment_reminder",
  });
  if (enqueued) {
    log("NOTIFICATIONS", "Demo reminder enqueued for /appointments/avisos.");
  }
}

async function createFutureDemoAppointments(
  facility: FacilityContext,
  patientIds: string[]
): Promise<number> {
  log("SCHEDULING", "Creating future demo appointments (investor demo)...");
  const client = getClient();

  const types = (await client.scheduling.types.list({})) as Array<{
    id: string;
    name: string;
    defaultDurationMinutes: number;
  }>;
  const typeByName = new Map(types.map((type) => [type.name, type]));
  const consulta = typeByName.get("Consulta nueva");
  const control = typeByName.get("Control");
  const procedimiento = typeByName.get("Procedimiento");
  if (!(consulta && control && procedimiento)) {
    log("SCHEDULING", "Skipping demo appointments: types not found.");
    return 0;
  }

  const practitioners = facility.practitioners.slice(0, 4);
  const patients = patientIds.slice(0, 6);
  if (practitioners.length === 0 || patients.length === 0) {
    return 0;
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Próximos 5 días hábiles (incluye hoy para la consola de admisión).
  const days: Date[] = [];
  for (let offset = 0; days.length < 5; offset++) {
    const day = new Date(today);
    day.setDate(day.getDate() + offset);
    if (day.getDay() === 0 || day.getDay() === 6) {
      continue;
    }
    days.push(day);
  }

  // Jornada típica: control corto, consulta nueva, consulta de control y
  // procedimiento — rotando profesional y paciente por día.
  const slots: Array<{
    hour: number;
    minute: number;
    type: { id: string };
    reason: string;
  }> = [
    {
      hour: 8,
      minute: 0,
      type: control,
      reason: "Control de paciente crónico",
    },
    { hour: 9, minute: 30, type: consulta, reason: "Consulta de valoración" },
    { hour: 11, minute: 0, type: consulta, reason: "Consulta de seguimiento" },
    { hour: 15, minute: 0, type: procedimiento, reason: "Procedimiento menor" },
  ];

  let created = 0;
  let firstTodayAppointmentId: string | null = null;

  for (const [dayIndex, day] of days.entries()) {
    for (const [slotIndex, slot] of slots.entries()) {
      const practitioner =
        practitioners[(dayIndex + slotIndex) % practitioners.length];
      const patientId = patients[(dayIndex + slotIndex) % patients.length];
      if (!(practitioner && patientId)) {
        continue;
      }

      const scheduledAt = new Date(day);
      scheduledAt.setHours(slot.hour, slot.minute, 0, 0);

      const createdAppointment = await client.appointments.create({
        patientId,
        practitionerId: practitioner.id,
        siteId: facility.siteId,
        serviceUnitId: facility.serviceUnitId,
        typeId: slot.type.id,
        scheduledAt,
        reason: slot.reason,
        notes: null,
        override: true,
        overrideReason: "Seed demo inversores",
      });
      created += 1;
      if (dayIndex === 0 && slotIndex === 0) {
        firstTodayAppointmentId = createdAppointment.id;
      }
    }
  }

  // Una cita confirmada hoy para la demo del ciclo de vida.
  if (firstTodayAppointmentId) {
    await client.appointments.confirm({ id: firstTodayAppointmentId });
  }

  // Demo de la bandeja de avisos (nunca tumba el seed).
  await enqueueDemoNotification(facility, firstTodayAppointmentId);

  // Demo de la lista de espera (nunca tumba el seed).
  await createDemoWaitlist(facility, patientIds);

  // Demo de series: crea sus propias citas (nunca tumba el seed).
  created += await createDemoSeries(facility, patientIds);

  log("SCHEDULING", `Future demo appointments: ${created}`);
  return created;
}

/**
 * Demo de series (Lote 4): 3 controles de diabetes semanales para el paciente
 * [0] (narrativa diabetes) con la primera profesional con parrilla. Martes
 * 10:00, tres semanas fuera de la ventana de citas demo para no colisionar
 * con nada. Vía `appointments.bookSeries` por la vía normal (sin override),
 * con `visitType: follow_up`: ejercita preview + reserva secuencial en datos
 * demo. try/catch propio: la demo nunca tumba el seed.
 */
async function createDemoSeries(
  facility: FacilityContext,
  patientIds: string[]
): Promise<number> {
  const patientId = patientIds[0];
  const practitioner = facility.practitioners[0];
  if (!(patientId && practitioner)) {
    log("SCHEDULING", "Skipping demo series: missing patient/practitioner.");
    return 0;
  }
  const client = getClient();

  const start = new Date();
  start.setDate(start.getDate() + 21);
  while (start.getDay() !== 2) {
    start.setDate(start.getDate() + 1);
  }
  start.setHours(10, 0, 0, 0);

  const seriesInput = {
    cadence: "weekly",
    durationMinutes: 20,
    occurrences: 3,
    patientId,
    practitionerId: practitioner.id,
    reason: "Control de diabetes (serie demo)",
    siteId: facility.siteId,
    startAt: start,
  } as const;

  try {
    const preview = (await client.scheduling.previewSeries(seriesInput)) as {
      summary: string;
    };
    log("SCHEDULING", `Demo series preview: ${preview.summary}`);
    const booked = (await client.appointments.bookSeries({
      ...seriesInput,
      visitType: "follow_up",
    })) as { createdCount: number; summary: string };
    log("SCHEDULING", `Demo series booked: ${booked.summary}`);
    return booked.createdCount;
  } catch (error) {
    log(
      "SCHEDULING",
      `Skipping demo series: ${error instanceof Error ? error.message : error}`
    );
    return 0;
  }
}
/**
 * Demo de la lista de espera: 3 solicitudes coherentes con las narrativas
 * ([0] diabetes, [3] artrosis de rodilla, [6] salud mental) y con la agenda
 * demo (misma sede, modalidades válidas). Se crean vía `waitlist.add`, que
 * ejercita el router en datos demo. Cada entrada va en su propio try/catch:
 * la demo nunca tumba el seed.
 */
async function createDemoWaitlist(
  facility: FacilityContext,
  patientIds: string[]
): Promise<void> {
  if (patientIds.length < 9) {
    log("SCHEDULING", "Skipping demo waitlist: not enough patients.");
    return;
  }
  const client = getClient();
  const today = new Date();
  const inDays = (days: number) => {
    const day = new Date(today);
    day.setDate(day.getDate() + days);
    return localDateKey(day);
  };

  const entries = [
    {
      earliestDate: inDays(1),
      latestDate: inDays(30),
      modality: "presencial",
      patientId: patientIds[0] as string,
      priority: "priority",
      reason: "Control de diabetes sin cupo disponible",
      siteId: facility.siteId,
      specialtyCode: "MEDINT",
      specialtyName: "Medicina Interna",
    },
    {
      earliestDate: inDays(3),
      latestDate: inDays(21),
      modality: "presencial",
      patientId: patientIds[3] as string,
      priority: "normal",
      reason: "Valoración de ortopedia (rodilla) sin cupo disponible",
      siteId: facility.siteId,
    },
    {
      earliestDate: null,
      latestDate: null,
      modality: "telemedicina",
      patientId: patientIds[6] as string,
      priority: "normal",
      reason: "Control de salud mental por teleconsulta",
      siteId: facility.siteId,
      specialtyCode: "PSIQUI",
      specialtyName: "Psiquiatría",
    },
  ];

  let created = 0;
  for (const entry of entries) {
    if (!entry.patientId) {
      continue;
    }
    try {
      await client.waitlist.add(entry);
      created += 1;
    } catch (error) {
      logError(
        "SCHEDULING",
        `Demo waitlist entry skipped: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  log("SCHEDULING", `Demo waitlist: ${created} entries.`);
}

// ─── Main Seed Runner ───────────────────────────────────────────────────────

export async function runSeed(
  options: { clean?: boolean } = {}
): Promise<SeedResult> {
  log("START", "WellFit EMR Seed Script");
  log("START", `Seed user: ${SEED_USER.email}`);

  const hasData = await hasExistingSeedData();

  if (hasData && !options.clean) {
    logError(
      "START",
      "Existing seed data detected. Run with --clean to overwrite, or use a fresh database."
    );
    throw new Error(
      "Seed data already exists. Use --clean flag to remove previous data before seeding."
    );
  }

  if (options.clean && hasData) {
    await cleanSeedData();
  }

  // Ensure seed user exists
  await ensureSeedUserExists(db);
  log("AUTH", `Seed user ready: ${SEED_USER.id}`);

  const rbacSync = await syncRbacMatrix(db);
  log(
    "RBAC",
    `Matrix synced (${rbacSync.permissions.inserted} permissions, ${rbacSync.roles.inserted} roles, ${rbacSync.rolePermissions.inserted} grants inserted)`
  );

  // Grant the seed user the roles it needs: security_admin (rips.sync + admin
  // perms), physician (clinical writes), and billing (rips.export + billing). Router clients must pass
  // permissionProcedure enforcement (e.g. ripsReference.syncAll).
  const SEED_USER_ROLES = [
    CLINICAL_ROLES.SECURITY_ADMIN,
    CLINICAL_ROLES.PHYSICIAN,
    CLINICAL_ROLES.BILLING,
  ];
  await db
    .delete(userClinicalRole)
    .where(eq(userClinicalRole.userId, SEED_USER.id));
  const roles = await db
    .select()
    .from(clinicalRole)
    .where(inArray(clinicalRole.code, SEED_USER_ROLES));
  const missing = SEED_USER_ROLES.filter(
    (code) => !roles.some((role) => role.code === code)
  );
  if (missing.length > 0) {
    throw new Error(`RBAC sync did not create roles: ${missing.join(", ")}`);
  }
  await db.insert(userClinicalRole).values(
    roles.map((role) => ({
      id: crypto.randomUUID(),
      userId: SEED_USER.id,
      roleId: role.id,
      effectiveFrom: new Date("2024-01-01T08:00:00-05:00"),
    }))
  );
  log(
    "RBAC",
    `Seed user assigned roles: ${roles.map((r) => r.code).join(", ")}`
  );

  // Sync catalogs first (REQUIRED — no hardcoded codes)
  await syncCatalogs();

  // Create facilities
  const facility = await createFacilities();

  // Appointment engine: types, weekly schedules and a demo block
  await createSchedulingData(facility);

  // Test users: one per clinical role for RBAC matrix testing (site-bound so
  // their actor context resolves sites without needing a practitioner link).
  await createRoleTestUsers(facility.siteId);

  // Create patients with narratives
  const narratives = createNarratives();
  log(
    "PATIENTS",
    `Creating ${narratives.length} patients with full histories...`
  );

  const totals = createEmptySeedResult();

  const demoPatientIds: string[] = [];
  for (const [index, narrative] of narratives.entries()) {
    const { patientId, stats } = await createPatientData(
      narrative,
      facility,
      index
    );
    demoPatientIds.push(patientId);
    addSeedStats(totals, stats);
  }

  // Citas futuras en la agenda para la demo (calendario + consola de admisión).
  totals.appointmentsCreated += await createFutureDemoAppointments(
    facility,
    demoPatientIds
  );

  totals.ripsExportsCreated = await createRipsExportsForPayers(
    facility,
    totals
  );

  const billingItemsCreated = await seedBillingItems();
  totals.billingItemsCreated = billingItemsCreated;

  // Summary
  log("DONE", "Seed completed successfully!");
  log("DONE", `Patients:      ${totals.patientsCreated}`);
  log("DONE", `Appointments:  ${totals.appointmentsCreated}`);
  log("DONE", `Encounters:    ${totals.encountersCreated}`);
  log("DONE", `Diagnoses:     ${totals.diagnosesCreated}`);
  log("DONE", `Observations:  ${totals.observationsCreated}`);
  log("DONE", `Procedures:    ${totals.proceduresCreated}`);
  log("DONE", `Medications:   ${totals.medicationsCreated}`);
  log("DONE", `Med Admins:    ${totals.medicationAdministrationsCreated}`);
  log("DONE", `Allergies:     ${totals.allergiesCreated}`);
  log("DONE", `Documents:     ${totals.clinicalDocumentsCreated}`);
  log("DONE", `Consents:      ${totals.consentsCreated}`);
  log("DONE", `Disclosures:   ${totals.dataDisclosuresCreated}`);
  log("DONE", `Service Req.:  ${totals.serviceRequestsCreated}`);
  log("DONE", `Diag Reports:  ${totals.diagnosticReportsCreated}`);
  log("DONE", `Interconsult.: ${totals.interconsultationsCreated}`);
  log("DONE", `Incapacities:  ${totals.incapacitiesCreated}`);
  log("DONE", `Attachments:   ${totals.attachmentsCreated}`);
  log("DONE", `IHCE bundles:  ${totals.ihceBundlesCreated}`);
  log("DONE", `RIPS exports:  ${totals.ripsExportsCreated}`);
  log("DONE", `Billing items:   ${totals.billingItemsCreated}`);
  log("DONE", `Contacts:      ${totals.contactsCreated}`);
  log("DONE", `Coverage:      ${totals.coverageCreated}`);

  return totals;
}

// ─── CLI Entrypoint ─────────────────────────────────────────────────────────

if (import.meta.main) {
  const clean = process.argv.includes("--clean");
  runSeed({ clean }).catch((error: unknown) => {
    logError("FATAL", error instanceof Error ? error.message : String(error));
    if (error instanceof Error && error.stack) {
      console.error(error.stack);
    }
    process.exit(1);
  });
}
