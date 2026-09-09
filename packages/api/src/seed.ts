import { hashAuthPassword } from "@ibt-his-platform/auth";
import { db } from "@ibt-his-platform/db";
import { account, user } from "@ibt-his-platform/db/schema/auth";
import {
  allergyIntolerance,
  appointment,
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
  encounterLocation,
  encounterParticipant,
  ihceBundle,
  incapacityCertificate,
  interconsultation,
  location,
  medicationAdministration,
  medicationDispense,
  medicationOrder,
  medicationReturn,
  observation,
  organization,
  patient,
  patientContact,
  patientIdentifier,
  payer,
  practitioner,
  practitionerRole,
  procedureRecord,
  referral,
  ripsExport,
  serviceRequest,
  serviceUnit,
  site,
  triageAssessment,
  userClinicalRole,
  userPractitionerLink,
} from "@ibt-his-platform/db/schema/clinical";
import { ripsReferenceEntry } from "@ibt-his-platform/db/schema/rips-reference";
import {
  availabilitySchedule,
  availabilitySlot,
  scheduleException,
} from "@ibt-his-platform/db/schema/scheduling";
import { createRouterClient } from "@orpc/server";
import { and, eq, inArray, isNull, like, sql } from "drizzle-orm";
import {
  listFinancingSchemes,
  listResidenceZones,
} from "./master-data/demographics";
import { defaultPatientDocumentType } from "./master-data/document-types";
import {
  demoOrganizationName,
  requireSeedFacility,
} from "./master-data/facilities";
import { getDemoUserByPlatformRoleCode } from "./master-data/role-profile";
import { appRouter } from "./routers/index";
import { CLINICAL_ROLES } from "./security/permissions";
import { syncRbacMatrix } from "./security/rbac-sync";
import {
  createSeedContext,
  ensureSeedUserExists,
  SEED_USER,
} from "./test-utils";

/*
 * ─────────────────────────────────────────────────────────────────────────────
 *  IBT HIS PLATFORM — COMPREHENSIVE SEED + INTEGRATION TEST FOUNDATION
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
  await db.delete(availabilitySlot);
  await db.delete(scheduleException);
  await db.delete(availabilitySchedule);
  await db.delete(encounter);
  await db.delete(appointment);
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

export const TEST_USER_PASSWORD = "IbtHis2026!";
export const SEED_ADMIN_PASSWORD = TEST_USER_PASSWORD;

async function ensureSeedAdminCredential(): Promise<void> {
  await db
    .insert(account)
    .values({
      accountId: SEED_USER.id,
      id: "seed-admin-credential",
      password: await hashAuthPassword(SEED_ADMIN_PASSWORD),
      providerId: "credential",
      userId: SEED_USER.id,
    })
    .onConflictDoNothing();
}

const ROLE_TEST_USERS: ReadonlyArray<{
  role: string;
  email: string;
  name: string;
}> = [
  {
    role: CLINICAL_ROLES.PHYSICIAN,
    email: "physician@ibt-his.local",
    name: "Test Médico",
  },
  {
    role: CLINICAL_ROLES.NURSE,
    email: "nurse@ibt-his.local",
    name: "Test Enfermera",
  },
  {
    role: CLINICAL_ROLES.RECEPTION,
    email: "reception@ibt-his.local",
    name: "Test Admisión",
  },
  {
    role: CLINICAL_ROLES.SCHEDULING_ADMIN,
    email: "scheduling@ibt-his.local",
    name: "Test Maestro de Agenda",
  },
  {
    role: CLINICAL_ROLES.BILLING,
    email: "billing@ibt-his.local",
    name: "Test Facturación",
  },
  {
    role: CLINICAL_ROLES.AUDITOR,
    email: "auditor@ibt-his.local",
    name: "Test Auditor",
  },
  {
    role: CLINICAL_ROLES.SECURITY_ADMIN,
    email: "security-admin@ibt-his.local",
    name: "Test Seguridad",
  },
  {
    role: CLINICAL_ROLES.SUPPORT,
    email: "support@ibt-his.local",
    name: "Test Soporte",
  },
  {
    role: CLINICAL_ROLES.PATIENT_PORTAL,
    email: "patient-portal@ibt-his.local",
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
    const catalogUser = getDemoUserByPlatformRoleCode(spec.role);
    const displayName = catalogUser
      ? `Test ${catalogUser.login_label}`
      : spec.name;
    const userId = `test-${spec.role}-user`;
    await db
      .insert(user)
      .values({
        id: userId,
        email: spec.email,
        name: displayName,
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

/**
 * Medicos que pueden entrar como si mismos.
 *
 * Las cuentas por rol (`physician@`) sirven para probar permisos, no para ver
 * una jornada: ese vinculo cayo en un profesional **sin parrilla**, mientras
 * las seis agendas reales quedaron en profesionales que no podian iniciar
 * sesion —y una de ellas colgando de la cuenta del administrador—. Con eso, la
 * unica forma de ver un dia completo era entrar como admin y **filtrar**, que
 * es justo lo contrario de «mi agenda».
 *
 * Estas cuentas se ligan a profesionales **con parrilla publicada**, de
 * especialidad y modalidad distintas, para poder comprobar que cada medico ve
 * lo suyo y solo lo suyo. `physician@` no se toca: es quien entrega el traspaso
 * en el recorrido ED→planta.
 */
const DOCTOR_ACCOUNTS: ReadonlyArray<{
  email: string;
  id: string;
  /** Por nombre y no por indice: un indice equivocado apunta en silencio a un
      profesional sin parrilla, que es como nacio este defecto. */
  practitionerName: string;
}> = [
  {
    email: "morales@ibt-his.local",
    id: "med-morales-user",
    practitionerName: "Dra. Juliana Morales",
  },
  {
    email: "vargas@ibt-his.local",
    id: "med-vargas-user",
    practitionerName: "Dra. Natalia Vargas",
  },
];

export async function createDoctorAccounts(facility: {
  practitioners: ReadonlyArray<{
    fullName: string;
    id: string;
    specialty: string;
  }>;
  siteId: string;
}): Promise<void> {
  const [physicianRole] = await db
    .select()
    .from(clinicalRole)
    .where(eq(clinicalRole.code, CLINICAL_ROLES.PHYSICIAN))
    .limit(1);
  if (!physicianRole) {
    throw new Error("RBAC sync did not create role: physician");
  }
  const passwordHash = await hashAuthPassword(TEST_USER_PASSWORD);

  for (const doctor of DOCTOR_ACCOUNTS) {
    const target = facility.practitioners.find(
      (candidate) => candidate.fullName === doctor.practitionerName
    );
    if (!target) {
      throw new Error(
        `No existe el profesional ${doctor.practitionerName} para la cuenta ${doctor.email}.`
      );
    }

    /*
      Una cuenta de medico ligada a un profesional sin parrilla es una cuenta
      que no puede ver su propia agenda —el defecto que este bloque arregla—.
      Se comprueba aqui y se rompe la siembra, en vez de sembrar una cuenta que
      parece correcta hasta que alguien entra y encuentra el dia vacio.
    */
    const [published] = await db
      .select({ total: sql<number>`count(*)` })
      .from(availabilitySlot)
      .where(eq(availabilitySlot.practitionerId, target.id));
    if (!published || Number(published.total) === 0) {
      throw new Error(
        `${target.fullName} no tiene cupos publicados: la cuenta ${doctor.email} veria una agenda vacia.`
      );
    }

    await db
      .insert(user)
      .values({
        banExpires: null,
        banReason: null,
        banned: false,
        email: doctor.email,
        emailVerified: true,
        id: doctor.id,
        image: null,
        name: target.fullName,
        role: "user",
        twoFactorEnabled: false,
      })
      .onConflictDoNothing();
    await db
      .insert(account)
      .values({
        accountId: doctor.id,
        id: `${doctor.id}-credential`,
        password: passwordHash,
        providerId: "credential",
        userId: doctor.id,
      })
      .onConflictDoNothing();
    await db
      .delete(userClinicalRole)
      .where(
        and(
          eq(userClinicalRole.userId, doctor.id),
          eq(userClinicalRole.roleId, physicianRole.id)
        )
      );
    await db.insert(userClinicalRole).values({
      effectiveFrom: new Date("2024-01-01T08:00:00-05:00"),
      id: crypto.randomUUID(),
      roleId: physicianRole.id,
      siteId: facility.siteId,
      userId: doctor.id,
    });
    await db
      .delete(userPractitionerLink)
      .where(eq(userPractitionerLink.userId, doctor.id));
    await db.insert(userPractitionerLink).values({
      effectiveFrom: new Date("2024-01-01T08:00:00-05:00"),
      id: crypto.randomUUID(),
      linkType: "primary",
      practitionerId: target.id,
      userId: doctor.id,
    });
    log(
      "AUTH",
      `Médico ${doctor.email} → ${target.fullName} (${target.specialty})`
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
    // Ordered so repeated seeds pick the same code: LIMIT without ORDER BY is
    // engine-dependent, and both sites now resolve their municipality here.
    .orderBy(ripsReferenceEntry.code)
    .limit(1);

  if (!entry) {
    throw new Error(
      `No enabled codes found in '${tableName}'. Sync catalogs first.`
    );
  }

  codeCache[tableName].set("__any__", entry.code);
  return entry.code;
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

/** Kaelin hospital — primary seed site (test users, service units). */
const PRIMARY_SEED_FACILITY_ID = "HGK";
/** Kaelin policlinic — secondary seed site. */
const SECONDARY_SEED_FACILITY_ID = "PKL";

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
  log("FACILITIES", "Creating base facilities from master-data catalog...");
  const client = getClient();
  // Resolved by explicit facility_id: the seed must not depend on YAML order.
  const primaryFacility = requireSeedFacility(PRIMARY_SEED_FACILITY_ID);
  const secondaryFacility = requireSeedFacility(SECONDARY_SEED_FACILITY_ID);

  const org = await client.facilities.createOrganization({
    name: demoOrganizationName(),
    repsCode: "1234567890",
    status: "active",
    taxId: "900123456",
  });
  log("FACILITIES", `Organization: ${org.name} (${org.id})`);

  // Municipality codes still come from the local SISPRO catalog available in
  // this genesis DB (Colombia tables). Facility names/codes are IBT canon;
  // Peru municipality binding is a later catalog mission.
  const municipalityCode = await getAnyEnabledCode("Municipio");

  const site = await client.facilities.createSite({
    organizationId: org.id,
    siteCode: primaryFacility.site_code,
    name: primaryFacility.display_name,
    municipalityCode,
    address: primaryFacility.address ?? undefined,
  });
  log("FACILITIES", `Site: ${site.name} (${site.id})`);

  const unit = await client.facilities.createServiceUnit({
    siteId: site.id,
    serviceCode: "CON-EXT",
    name: "Consulta Externa",
    careSetting: "ambulatory",
  });
  log("FACILITIES", `Service Unit: ${unit.name} (${unit.id})`);

  const secondarySite = await client.facilities.createSite({
    organizationId: org.id,
    siteCode: secondaryFacility.site_code,
    name: secondaryFacility.display_name,
    municipalityCode,
    address: secondaryFacility.address ?? undefined,
  });
  log("FACILITIES", `Site: ${secondarySite.name} (${secondarySite.id})`);

  const urgentUnit = await client.facilities.createServiceUnit({
    siteId: site.id,
    serviceCode: "URG-24H",
    name: "Urgencias 24 horas",
    careSetting: "urgent-care",
  });

  const imagingUnit = await client.facilities.createServiceUnit({
    siteId: secondarySite.id,
    serviceCode: "IMG-DX",
    name: "Imagenología diagnóstica",
    careSetting: "diagnostic",
  });

  const labUnit = await client.facilities.createServiceUnit({
    siteId: secondarySite.id,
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
  // Identidad peruana canonica (PER-ID-001): DNI de 8 digitos, no un codigo
  // tomado del catalogo colombiano TipoIdPISIS.
  const docType = defaultPatientDocumentType().code;

  for (const [index, p] of practitionerData.entries()) {
    const docNum = String(40_000_000 + index);
    const created = await client.facilities.createPractitioner({
      documentType: docType,
      documentNumber: docNum,
      fullName: p.fullName,
      active: true,
      // Colegiatura peruana: los profesionales sembrados son medicos, asi que
      // su colegio es el CMP. RETHUS es el registro colombiano.
      professionalCollege: "CMP",
      professionalRegistryNumber: String(30_000 + index),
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
      siteId: index % 2 === 0 ? site.id : secondarySite.id,
      roleCode: p.specialty,
      startAt: new Date("2024-01-01T08:00:00-05:00"),
    });
    log("FACILITIES", `Practitioner: ${created.fullName}`);
  }

  /*
    Quien es cada usuario como profesional.

    Solo el administrador tenia vinculo, y sin el un usuario puede tener el rol
    de medico pero **no ser nadie** para el sistema: no puede firmar como
    profesional, ni entregar un traspaso de responsabilidad, ni figurar como
    quien recibe. La cuenta de medico y la de enfermeria se vinculan a
    profesionales **distintos** a proposito: un traspaso lo entrega uno y lo
    acepta otro, y con una sola persona ese circuito no se puede recorrer.
  */
  const LINKED_USERS: ReadonlyArray<{ index: number; role: string }> = [
    { index: 0, role: "" },
    { index: 1, role: CLINICAL_ROLES.PHYSICIAN },
    { index: 2, role: CLINICAL_ROLES.NURSE },
  ];

  for (const link of LINKED_USERS) {
    const target = practitioners[link.index];
    if (!target) {
      continue;
    }
    const userId = link.role ? `test-${link.role}-user` : SEED_USER.id;
    await db.insert(userPractitionerLink).values({
      id: crypto.randomUUID(),
      userId,
      practitionerId: target.id,
      linkType: "primary",
      effectiveFrom: new Date("2024-01-01T08:00:00-05:00"),
    });
    log("FACILITIES", `Usuario ${userId} → ${target.fullName}`);
  }

  // Pagadores desde el catalogo de financiamiento peruano. `CodigoEAPByNit` es
  // el catalogo colombiano de EAPB por NIT: sembraba EPS que no operan en Peru.
  const payerReferences = listFinancingSchemes()
    .filter((scheme) => scheme.kind !== "out_of_pocket")
    .map((scheme) => ({
      code: scheme.code,
      name: scheme.display_name,
      payerType: scheme.kind === "private_insurance" ? "prepaid" : "public",
    }));

  const payers: Array<{ id: string; name: string; code: string }> = [];
  for (const payerReference of payerReferences) {
    const [createdPayer] = await db
      .insert(payer)
      .values({
        id: crypto.randomUUID(),
        payerType: payerReference.payerType,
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
      { id: secondarySite.id, name: secondarySite.name },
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
  /** Codigo canonico peruano: M masculino, F femenino, I intersexual. */
  sexAtBirth: string;
  /** Codigo UBIGEO de departamento (dos digitos). */
  ubigeoCode: string;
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
      sexAtBirth: "F",
      genderIdentity: "F",
      countrySearch: "Colombia",
      ubigeoCode: "15",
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
      sexAtBirth: "M",
      genderIdentity: "M",
      countrySearch: "Colombia",
      ubigeoCode: "15",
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
      sexAtBirth: "F",
      genderIdentity: "F",
      countrySearch: "Colombia",
      ubigeoCode: "15",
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
      sexAtBirth: "M",
      genderIdentity: "M",
      countrySearch: "Colombia",
      ubigeoCode: "15",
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
      sexAtBirth: "F",
      genderIdentity: "F",
      countrySearch: "Colombia",
      ubigeoCode: "15",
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
      sexAtBirth: "M",
      genderIdentity: "M",
      countrySearch: "Colombia",
      ubigeoCode: "15",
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
      sexAtBirth: "F",
      genderIdentity: "F",
      countrySearch: "Colombia",
      ubigeoCode: "15",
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
      sexAtBirth: "M",
      genderIdentity: "M",
      countrySearch: "Colombia",
      ubigeoCode: "15",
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
      sexAtBirth: "F",
      genderIdentity: "F",
      countrySearch: "Colombia",
      ubigeoCode: "15",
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
      sexAtBirth: "M",
      genderIdentity: "M",
      countrySearch: "Colombia",
      ubigeoCode: "15",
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
  // UBIGEO peruano y zona canonica: la tabla `Municipio` de SISPRO es
  // colombiana y `ZonaVersion2` usa sus codigos.
  const municipalityCode = narrative.ubigeoCode;
  const zoneCode = listResidenceZones()[0]?.code ?? "URBANO";

  // DNI: ocho digitos. El rango anterior (1_050_000_000) era de diez y la
  // validacion canonica lo rechaza.
  const patientDocNum = String(70_000_000 + docIndex);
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
    identifierSystem: "ibt-his-mrn",
    identifierType: "MR",
    identifierValue: `WF-${String(docIndex + 1).padStart(6, "0")}`,
    isCurrent: true,
  });

  await db.insert(patientContact).values({
    id: crypto.randomUUID(),
    patientId,
    contactType: "emergency",
    fullName: `${narrative.lastName1} ${docIndex % 2 === 0 ? "Gómez" : "López"}`,
    relationshipCode: docIndex % 2 === 0 ? "conyuge" : "familiar",
    phone: `300555${String(1000 + docIndex).padStart(4, "0")}`,
    email: `contacto.${docIndex + 1}@ibt-his.example`,
    address: `Carrera ${10 + docIndex} # ${20 + docIndex}-35`,
    isPrimary: true,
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

  return { contacts: 1, coverage: 1 };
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

/**
 * Clase FHIR del episodio a partir del grupo de servicio del guion.
 *
 * `encounter_class` es la clase FHIR —AMB/EMER/IMP/OBSENC— y describe **como**
 * se atiende. El seed escribia ahi el codigo del catalogo RIPS «GrupoServicios»
 * («01»), de modo que el campo que sostiene R—04 acababa lleno de codigos de
 * facturacion colombianos y la pantalla mostraba «01» donde debia decir
 * «Ambulatorio».
 */
function fhirEncounterClassFor(serviceGroup: string): string {
  const normalized = serviceGroup.toLowerCase();
  if (normalized.includes("urgencia") || normalized.includes("emergencia")) {
    return "EMER";
  }
  if (normalized.includes("hospitalizac") || normalized.includes("internam")) {
    return "IMP";
  }
  if (normalized.includes("observaci")) {
    return "OBSENC";
  }
  return "AMB";
}

async function resolveEncounterCodes(encNarrative: EncounterNarrative) {
  const encounterClass = fhirEncounterClassFor(
    encNarrative.encounterClassSearch
  );
  const serviceGroupCode = await resolveCode(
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
    causaExterna,
    condicionDestino,
    encounterClass,
    finalidad,
    modality,
    serviceGroupCode,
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

  /*
    `MIGRACION_HISTORICA` porque es la verdad: estas son citas de un historial
    que se esta sembrando, a horas que no salen de ninguna parrilla publicada.
    La guardia de reserva las paro en la primera siembra limpia despues de
    encenderla, y la respuesta correcta era declararlas —no aflojar la regla ni
    fabricarle al seed una parrilla que justificara cada hora.
  */
  await client.appointments.create({
    patientId,
    practitionerId: practitioner.id,
    siteId: facility.siteId,
    serviceUnitId: facility.serviceUnitId,
    scheduledAt,
    durationMinutes: 30,
    extemporaneousReason: "MIGRACION_HISTORICA",
    reason: encNarrative.appointmentReason,
    notes: encNarrative.notes || null,
  });
  stats.appointments++;

  const codes = await resolveEncounterCodes(encNarrative);

  /*
    El financiador se cuelga al abrir porque el paciente ya lo trae: la
    cobertura se sembro antes que el episodio. Sin esto, el seed producia 24
    episodios cerrados sin financiador — un estado que D-1 prohibe y que las
    invariantes encontraron en cuanto se sembro de cero.
  */
  const [seedCoverage] = await db
    .select({ id: coverage.id })
    .from(coverage)
    .where(eq(coverage.patientId, patientId))
    .limit(1);
  const patientCoverageId = seedCoverage?.id ?? null;

  const startedAt = new Date(scheduledAt.getTime() + 15 * 60_000);
  const endedAt = new Date(startedAt.getTime() + 30 * 60_000);

  const encounter = await client.encounters.create({
    patientId,
    siteId: facility.siteId,
    serviceUnitId: facility.serviceUnitId,
    encounterClass: codes.encounterClass,
    serviceGroupCode: codes.serviceGroupCode,
    coverageId: patientCoverageId,
    reasonForVisit: encNarrative.reasonForVisit,
    startedAt,
    status: "in-progress",
    finalidadConsultaCode: codes.finalidad,
    causeExternalCode: codes.causaExterna,
    condicionDestinoCode: codes.condicionDestino,
  });
  stats.encounters++;

  // El profesional responsable del episodio.
  //
  // El modelo lo soporta desde el principio y nada lo poblaba, asi que el
  // listado mostraba «Sin asignar» en todas las filas: una columna que nunca
  // dice nada acaba estorbando mas que ayudando.
  await client.encounterParticipants.create({
    encounterId: encounter.id,
    participantRole: "primary",
    practitionerId: practitioner.id,
    startedAt,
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

  /*
    El episodio se cierra **al final**, cuando ya ocurrio todo lo que ocurrio
    dentro de el.

    Se cerraba justo despues de crearlo, y todo lo demas —diagnosticos,
    procedimientos, medicacion, administracion— se escribia sobre un episodio
    que segun la propia historia ya habia terminado. Aguanto mientras nadie lo
    comprobaba; el dia que se prohibio administrar despues del alta, el seed
    dejo de correr entero y la base quedaba con un paciente y ningun cupo.

    Cerrarlo aqui es ademas lo que pasa de verdad: un episodio termina cuando
    termina, no cuando empieza.
  */
  await client.encounters.close({
    id: encounter.id,
    endedAt,
    status: encNarrative.status,
  });

  /*
    Y se cierra la participacion con el. `encounters.close` no pasa por el alta
    —que si las cierra— asi que el seed dejaba 24 profesionales figurando como
    responsables de atenciones terminadas. La fecha es la del episodio, que es
    un hecho y no una suposicion.
  */
  await db
    .update(encounterParticipant)
    .set({ endedAt })
    .where(
      and(
        eq(encounterParticipant.encounterId, encounter.id),
        isNull(encounterParticipant.endedAt)
      )
    );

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
  const docType = defaultPatientDocumentType().code;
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

    /*
      Cada paciente se separa 45 minutos del anterior. Sin ese desplazamiento
      la hora era la misma para todos —solo cambiaba el mes— y dos pacientes
      que compartian profesional acababan citados al mismo minuto. Lo encontro
      la guardia de reserva en la primera siembra limpia tras encenderla: un
      estado que el seed llevaba produciendo y que nadie miraba.

      45 y no 30 porque las citas duran 30: dos consecutivas se tocan, y
      tocarse no es solaparse, pero dejar el margen justo invita a que el
      proximo cambio lo rompa sin enterarse.
    */
    const scheduledAt = new Date(
      Date.now() -
        (narrative.encounters.length - encounterIndex) *
          30 *
          24 *
          60 *
          60 *
          1000 +
        docIndex * 45 * 60_000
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

interface OperationalDemoStats {
  appointments: number;
  encounters: number;
  schedules: number;
  slots: number;
}

function localDateValue(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

/**
 * Recreates a coherent ambulatory operating day on every clean seed. Historical
 * records exercise the clinical timeline; these records exercise the live
 * schedule -> admission -> waiting room -> encounter path visible today.
 */
/**
 * Referencias entre las dos sedes, en los tres estados que la bandeja necesita
 * mostrar: una recien enviada esperando decision, una aceptada y atendida
 * esperando contrarreferencia, y una ya cerrada.
 */
/**
 * Camas y el recorrido de un episodio real: urgencias -> UCI.
 *
 * Es el caso de aceptacion del modelo, asi que la demo debe poder mostrarlo sin
 * que nadie lo prepare a mano.
 */
/**
 * Cola de emergencia con las cuatro prioridades y un caso fuera de objetivo.
 *
 * La pantalla solo demuestra su valor si hay algo que este excedido: un tablero
 * todo en verde no ensena la decision que ayuda a tomar.
 */
/**
 * Ciclo de medicamento: dispensaciones y devoluciones con causa clinica.
 *
 * Incluye un reintegro y dos desechos, para que el reporte de desperdicio
 * muestre la distincion que existe para hacer: devolver no es desperdiciar.
 */
async function seedMedicationDispenses(): Promise<number> {
  log("PHARMACY", "Creating dispenses and clinical returns...");
  const [pharmacist] = await db
    .select({ id: practitioner.id })
    .from(practitioner)
    .limit(1);
  /*
    Solo ordenes de episodios **abiertos**. La comprobacion de invariantes
    encontro cuatro dispensaciones fechadas despues del cierre de su episodio:
    el seed las fechaba en `now - N horas` sin mirar el episodio, y los
    episodios historicos estan cerrados hace meses. El router ya prohibe
    dispensar sobre un episodio cerrado, asi que era un estado que solo la
    siembra podia producir — y aun asi lo producia.
  */
  const orders = await db
    .select({
      encounterId: medicationOrder.encounterId,
      id: medicationOrder.id,
      startedAt: encounter.startedAt,
    })
    .from(medicationOrder)
    .innerJoin(encounter, eq(medicationOrder.encounterId, encounter.id))
    .where(isNull(encounter.endedAt))
    .limit(4);

  if (!pharmacist || orders.length === 0) {
    return 0;
  }

  const plan = [
    { cost: 250, lot: "L-2026-0431", qty: 30, unit: "tableta" },
    { cost: 1850, lot: "L-2026-0512", qty: 10, unit: "ampolla" },
    { cost: 640, lot: "L-2026-0288", qty: 20, unit: "capsula" },
    { cost: 4200, lot: "L-2026-0177", qty: 6, unit: "vial" },
  ];

  const devoluciones = [
    // Vuelve a stock: no es desperdicio.
    { destination: "restock", index: 0, qty: 12, reason: "ALTA_PACIENTE" },
    // Se destruye: si lo es.
    {
      destination: "destroy",
      index: 1,
      note: "Rash cutaneo generalizado tras la segunda dosis",
      qty: 4,
      reason: "REACCION_ADVERSA",
    },
    {
      destination: "destroy",
      index: 3,
      note: "Cadena de frio interrumpida durante el traslado",
      qty: 2,
      reason: "DETERIORO_O_VENCIMIENTO",
    },
  ];

  const dispenseIds: string[] = [];
  for (const [index, item] of plan.entries()) {
    const order = orders[index % orders.length];
    if (!order) {
      continue;
    }
    const id = crypto.randomUUID();
    await db.insert(medicationDispense).values({
      createdBy: SEED_USER.id,
      // Dentro de la ventana del episodio, no del reloj de pared.
      dispensedAt: new Date(
        order.startedAt.getTime() + (index + 1) * 30 * 60 * 1000
      ),
      dispensedBy: pharmacist.id,
      encounterId: order.encounterId,
      id,
      lotNumber: item.lot,
      medicationOrderId: order.id,
      quantity: item.qty,
      returnedQuantity: 0,
      status: "dispensed",
      unit: item.unit,
      unitCostCents: item.cost,
    });
    dispenseIds.push(id);
  }

  let returns = 0;
  for (const item of devoluciones) {
    const dispenseId = dispenseIds[item.index];
    const source = plan[item.index];
    if (!(dispenseId && source)) {
      continue;
    }
    const wasted = item.destination === "destroy" ? item.qty * source.cost : 0;
    await db.insert(medicationReturn).values({
      createdBy: SEED_USER.id,
      destination: item.destination,
      dispenseId,
      id: crypto.randomUUID(),
      quantity: item.qty,
      reasonCode: item.reason,
      reasonNote: "note" in item ? item.note : null,
      returnedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      returnedBy: pharmacist.id,
      wastedCents: wasted,
    });
    await db
      .update(medicationDispense)
      .set({
        returnedQuantity: item.qty,
        status: item.qty >= source.qty ? "returned" : "partially_returned",
      })
      .where(eq(medicationDispense.id, dispenseId));
    returns += 1;
  }

  log(
    "PHARMACY",
    `${dispenseIds.length} dispensaciones, ${returns} devoluciones`
  );
  return dispenseIds.length;
}

async function seedTriage(facility: FacilityContext): Promise<number> {
  log("TRIAGE", "Creating emergency queue...");
  const [prescriber] = await db
    .select({ id: practitioner.id })
    .from(practitioner)
    .limit(1);
  // Un episodio de emergencia por caso: reutilizar el mismo dejaria una cola
  // con el mismo paciente cuatro veces, que en una demo parece un error.
  const people = await db.select({ id: patient.id }).from(patient).limit(4);
  const [unit] = await db
    .select({ id: serviceUnit.id })
    .from(serviceUnit)
    .where(eq(serviceUnit.siteId, facility.siteId))
    .limit(1);

  if (!(prescriber && unit) || people.length === 0) {
    return 0;
  }

  const open: Array<{ id: string }> = [];
  for (const person of people) {
    const id = crypto.randomUUID();
    await db.insert(encounter).values({
      encounterClass: "EMER",
      encounterType: "clinical",
      id,
      patientId: person.id,
      reasonForVisit: "Atencion de emergencia",
      serviceUnitId: unit.id,
      siteId: facility.siteId,
      startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      status: "in-progress",
    });
    // El medico de urgencias queda como responsable: sin esto el censo y el
    // listado muestran «Sin asignar» en los episodios mas visibles del demo.
    await db.insert(encounterParticipant).values({
      encounterId: id,
      id: crypto.randomUUID(),
      participantRole: "primary",
      practitionerId: prescriber.id,
      startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    });
    open.push({ id });
  }

  const now = Date.now();
  const cases = [
    {
      minutesAgo: 8,
      priority: "I",
      reason: "Dolor toracico opresivo con sudoracion",
      vitals: "PA 90/60 · FC 118 · SatO2 91 %",
    },
    {
      minutesAgo: 34,
      priority: "II",
      reason: "Disnea subita en paciente asmatico",
      vitals: "FR 28 · SatO2 93 %",
    },
    {
      minutesAgo: 25,
      priority: "III",
      reason: "Herida cortante en antebrazo, requiere sutura",
      vitals: "Estable, sin sangrado activo",
    },
    {
      minutesAgo: 95,
      priority: "IV",
      reason: "Odinofagia de tres dias sin fiebre",
      vitals: "Afebril, buen estado general",
    },
  ];

  let created = 0;
  for (const [index, item] of cases.entries()) {
    const target = open[index % open.length];
    if (!target) {
      continue;
    }
    await db.insert(triageAssessment).values({
      assessedAt: new Date(now - item.minutesAgo * 60_000),
      assessedBy: prescriber.id,
      createdBy: SEED_USER.id,
      encounterId: target.id,
      id: crypto.randomUUID(),
      priority: item.priority,
      reasonText: item.reason,
      startedCareAt: null,
      vitalsNote: item.vitals,
    });
    created += 1;
  }

  log("TRIAGE", `${created} pacientes clasificados`);
  return created;
}

async function seedLocationsAndStay(
  facility: FacilityContext
): Promise<number> {
  log("LOCATIONS", "Creating beds and an emergency-to-ICU stay...");
  const units = facility.serviceUnits;
  const urgencias = units.find((u) => /urgen|emerg/i.test(u.name)) ?? units[0];
  const hospital = units.find((u) => u.id !== urgencias?.id) ?? units[1];
  if (!(urgencias && hospital)) {
    return 0;
  }

  const beds = [
    { code: "URG-01", kind: "bed", name: "Urgencias 1", unit: urgencias.id },
    { code: "URG-02", kind: "bed", name: "Urgencias 2", unit: urgencias.id },
    { code: "UCI-01", kind: "bed", name: "UCI 1", unit: hospital.id },
    { code: "UCI-02", kind: "bed", name: "UCI 2", unit: hospital.id },
    { code: "UCI-03", kind: "bed", name: "UCI 3", unit: hospital.id },
  ];

  const created: Record<string, string> = {};
  for (const bed of beds) {
    const id = crypto.randomUUID();
    await db.insert(location).values({
      code: bed.code,
      id,
      kind: bed.kind,
      name: bed.name,
      serviceUnitId: bed.unit,
      siteId: facility.siteId,
      status: "available",
    });
    created[bed.code] = id;
  }

  // Un episodio ABIERTO: un tramo de ubicacion vigente sobre un episodio
  // cerrado seria incoherente, y es justo lo que `validateTransfer` prohibe.
  const [target] = await db
    .select({ id: encounter.id })
    .from(encounter)
    .where(isNull(encounter.endedAt))
    .limit(1);
  if (!target) {
    log("LOCATIONS", "Sin episodios abiertos: no se siembra recorrido.");
    return beds.length;
  }

  // Tramo cerrado en urgencias y tramo vigente en UCI, sobre el MISMO episodio.
  const now = Date.now();
  const admitted = new Date(now - 9 * 60 * 60 * 1000);
  const movedAt = new Date(now - 5 * 60 * 60 * 1000);

  await db.insert(encounterLocation).values({
    encounterId: target.id,
    endedAt: movedAt,
    id: crypto.randomUUID(),
    locationId: created["URG-01"] ?? null,
    reason: "Ingreso por dolor toracico",
    recordedBy: SEED_USER.id,
    serviceUnitId: urgencias.id,
    startedAt: admitted,
  });
  await db.insert(encounterLocation).values({
    encounterId: target.id,
    endedAt: null,
    id: crypto.randomUUID(),
    locationId: created["UCI-01"] ?? null,
    reason: "Indicacion de monitoreo continuo",
    recordedBy: SEED_USER.id,
    serviceUnitId: hospital.id,
    startedAt: movedAt,
  });
  if (created["URG-01"]) {
    await db
      .update(location)
      .set({ status: "available" })
      .where(eq(location.id, created["URG-01"]));
  }
  if (created["UCI-01"]) {
    await db
      .update(location)
      .set({ status: "occupied" })
      .where(eq(location.id, created["UCI-01"]));
  }
  await db
    .update(encounter)
    .set({ serviceUnitId: hospital.id })
    .where(eq(encounter.id, target.id));

  log("LOCATIONS", `${beds.length} camas y un recorrido urgencias -> UCI`);
  return beds.length;
}

async function seedReferrals(facility: FacilityContext): Promise<number> {
  log("REFERRALS", "Creating cross-site referrals...");
  const [origin, destination] = facility.sites;
  if (!(origin && destination)) {
    return 0;
  }

  const patients = await db.select({ id: patient.id }).from(patient).limit(3);
  const [prescriber] = await db
    .select({ id: practitioner.id })
    .from(practitioner)
    .limit(1);

  if (patients.length === 0 || !prescriber) {
    return 0;
  }

  const now = Date.now();
  const rows: Array<{
    clinicalSummary: string;
    counterReferralSummary?: string;
    inbound?: boolean;
    priority: string;
    reasonText: string;
    status: string;
  }> = [
    {
      clinicalSummary:
        "Paciente con hipertension arterial de dificil control pese a triple terapia. Se adjunta MAPA y perfil lipidico. Requiere valoracion por cardiologia.",
      priority: "urgente",
      reasonText: "Valoracion por cardiologia",
      status: "enviada",
    },
    {
      clinicalSummary:
        "Gestante de 32 semanas con diabetes gestacional. Control metabolico irregular. Se deriva para manejo conjunto con nutricion.",
      priority: "programada",
      reasonText: "Manejo conjunto de diabetes gestacional",
      status: "atendida",
    },
    {
      clinicalSummary:
        "Lesion cutanea pigmentada en region dorsal con cambios recientes de bordes. Se solicita dermatoscopia.",
      counterReferralSummary:
        "Dermatoscopia sin criterios de malignidad. Se indica control fotografico en 6 meses y fotoproteccion. No requiere biopsia.",
      priority: "programada",
      reasonText: "Dermatoscopia de lesion pigmentada",
      status: "contrarreferida",
    },
  ];

  // La cuarta va en sentido contrario: una red real deriva en ambas
  // direcciones, y sin eso la bandeja «Recibidas» de la sede principal queda
  // siempre vacia en la demo.
  rows.push({
    clinicalSummary:
      "Varon de 68 anos con dolor toracico atipico. ECG sin cambios agudos y troponina negativa. Se deriva para prueba de esfuerzo, no disponible en este establecimiento.",
    inbound: true,
    priority: "urgente",
    reasonText: "Prueba de esfuerzo",
    status: "enviada",
  });

  let created = 0;
  for (const [index, row] of rows.entries()) {
    const target = patients[index % patients.length];
    if (!target) {
      continue;
    }
    const inbound = "inbound" in row && row.inbound === true;
    const requestedAt = new Date(now - (index + 1) * 36 * 60 * 60 * 1000);
    await db.insert(referral).values({
      clinicalSummary: row.clinicalSummary,
      counterReferralSummary: row.counterReferralSummary ?? null,
      counterReferredAt:
        row.status === "contrarreferida" ? new Date(now - 3_600_000) : null,
      createdBy: SEED_USER.id,
      decisionAt: row.status === "enviada" ? null : requestedAt,
      decisionBy: row.status === "enviada" ? null : prescriber.id,
      destinationSiteId: inbound ? origin.id : destination.id,
      id: crypto.randomUUID(),
      originSiteId: inbound ? destination.id : origin.id,
      patientId: target.id,
      priority: row.priority,
      reasonText: row.reasonText,
      requestedAt,
      requestedBy: prescriber.id,
      status: row.status,
    });
    created += 1;
    log("REFERRALS", `${row.reasonText} (${row.status})`);
  }

  return created;
}

async function seedOperationalAmbulatoryDemo(
  facility: FacilityContext
): Promise<OperationalDemoStats> {
  log(
    "AGENDA E2E",
    "Creating practitioner rosters and today's patient flow..."
  );
  const client = getClient();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const end = new Date(today);
  end.setDate(end.getDate() + 41);

  const scheduleDefinitions = [
    { practitionerIndex: 0, specialtyCode: "MEDINT", modality: "presencial" },
    { practitionerIndex: 2, specialtyCode: "PEDIAT", modality: "presencial" },
    { practitionerIndex: 4, specialtyCode: "PSIQUI", modality: "telemedicina" },
    { practitionerIndex: 6, specialtyCode: "GINOBS", modality: "presencial" },
    { practitionerIndex: 8, specialtyCode: "MEDGEN", modality: "presencial" },
    { practitionerIndex: 10, specialtyCode: "MEDINT", modality: "presencial" },
  ] as const;

  let generatedSlots = 0;
  for (const definition of scheduleDefinitions) {
    const practitioner = facility.practitioners[definition.practitionerIndex];
    if (!practitioner) {
      continue;
    }
    const result = await client.scheduling.createSchedule({
      practitionerId: practitioner.id,
      siteId: facility.siteId,
      serviceUnitId: facility.serviceUnitId,
      specialtyCode: definition.specialtyCode,
      startDate: localDateValue(today),
      endDate: localDateValue(end),
      timeBlocks: [
        { label: "Consulta mañana", startTime: "07:00", endTime: "12:00" },
        { label: "Consulta tarde", startTime: "13:00", endTime: "21:00" },
      ],
      slotDurationMinutes: 30,
      bufferMinutes: 0,
      weekdays: "0,1,2,3,4,5,6",
      modality: definition.modality,
      allowOverbooking: true,
      cancellationLeadMinutes: 120,
      maxOverbookingsPerDay: 2,
      notes: `Parrilla demostrativa E2E — ${practitioner.specialty}`,
    });
    generatedSlots += result.generatedSlots;
  }

  const cardiologyService = await client.scheduling.createSchedule({
    practitionerId: null,
    siteId: facility.siteId,
    serviceUnitId: facility.serviceUnitId,
    specialtyCode: "CARDIO",
    startDate: localDateValue(today),
    endDate: localDateValue(end),
    timeBlocks: [
      { label: "Consulta mañana", startTime: "09:00", endTime: "12:00" },
      { label: "Consulta tarde", startTime: "14:00", endTime: "17:00" },
    ],
    slotDurationMinutes: 30,
    bufferMinutes: 0,
    weekdays: "1,2,3,4,5",
    modality: "presencial",
    allowOverbooking: true,
    cancellationLeadMinutes: 120,
    maxOverbookingsPerDay: 2,
    notes: "Parrilla service-level demo — Cardiología (pool del offering)",
  });
  generatedSlots += cardiologyService.generatedSlots;

  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const todaysSlots = await db
    .select()
    .from(availabilitySlot)
    .where(
      and(
        eq(availabilitySlot.siteId, facility.siteId),
        sql`${availabilitySlot.startAt} >= ${today}`,
        sql`${availabilitySlot.startAt} < ${tomorrow}`
      )
    );
  todaysSlots.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());

  const demoPatients = await db.select().from(patient).limit(10);
  const statuses = [
    "completed",
    "completed",
    "arrived",
    "arrived",
    "confirmed",
    "confirmed",
    "scheduled",
    "scheduled",
    "no-show",
    "cancelled",
  ] as const;
  const reasons = [
    "Control de diabetes y revisión de laboratorios",
    "Seguimiento de hipertensión arterial",
    "Dolor abdominal y náuseas de tres días",
    "Control pediátrico y esquema de vacunación",
    "Valoración por palpitaciones ocasionales",
    "Seguimiento prenatal programado",
    "Primera consulta de medicina interna",
    "Control de tratamiento y renovación de fórmula",
    "Control respiratorio programado",
    "Valoración dermatológica de seguimiento",
  ];

  let encountersCreated = 0;
  let appointmentsCreated = 0;
  for (let index = 0; index < statuses.length; index++) {
    const slot = todaysSlots[index];
    const demoPatient = demoPatients[index];
    if (!(slot && demoPatient)) {
      continue;
    }
    const status = statuses[index] ?? "scheduled";
    const appointmentId = crypto.randomUUID();
    let encounterId: string | null = null;

    if (status === "completed" || (status === "arrived" && index % 2 === 1)) {
      encounterId = crypto.randomUUID();
      const startedAt = new Date(slot.startAt.getTime() + 10 * 60_000);
      const endedAt =
        status === "completed"
          ? new Date(startedAt.getTime() + 35 * 60_000)
          : null;

      const [demoCoverage] = await db
        .select({ id: coverage.id })
        .from(coverage)
        .where(eq(coverage.patientId, demoPatient.id))
        .limit(1);

      await db.insert(encounter).values({
        id: encounterId,
        patientId: demoPatient.id,
        siteId: facility.siteId,
        serviceUnitId: facility.serviceUnitId,
        encounterType: "clinical",
        encounterClass: "AMB",
        coverageId: demoCoverage?.id ?? null,
        reasonForVisit: reasons[index] ?? "Consulta ambulatoria programada",
        startedAt,
        endedAt,
        status: status === "completed" ? "finished" : "in-progress",
      });

      /*
        Un episodio cerrado lleva diagnostico principal (D-2). Estos nacian sin
        ninguno: eran los dos que las invariantes marcaban como «cerrado sin
        diagnostico principal» en cada siembra limpia. No es un adorno — una
        atencion de la que no consta de que se atendio al paciente no describe
        ninguna consulta real, y el seed esta para describir un hospital que
        podria existir.
      */
      if (endedAt) {
        await db.insert(diagnosis).values({
          certainty: "confirmed",
          code: "Z000",
          codeSystem: "CIE10",
          description: "Examen medico general",
          diagnosisType: "01",
          encounterId,
          id: crypto.randomUUID(),
          onsetAt: startedAt,
          rank: 1,
        });
      }
      // El profesional del cupo es quien atiende: la agenda ya lo sabe y sin
      // copiarlo aqui el episodio nace sin responsable. Un cupo de servicio no
      // tiene profesional, y en ese caso no se inventa uno.
      if (slot.practitionerId) {
        await db.insert(encounterParticipant).values({
          encounterId,
          // La participacion termina cuando termina el episodio. Dejarla
          // abierta deja al profesional como responsable de algo terminado.
          endedAt,
          id: crypto.randomUUID(),
          participantRole: "primary",
          practitionerId: slot.practitionerId,
          startedAt,
        });
      }
      /*
        Un acto clinico dentro del episodio vivo.

        Los episodios en curso nacian sin ningun acto, y eso describe un
        hospital que no existe: un paciente que ya esta en consulta tiene
        procedimientos hechos y **pendientes de facturar** — que es justo el
        estado que la conciliacion de R—06 existe para detectar. Sin el, la
        pantalla de facturacion enseña siempre cero y el recorrido que la
        defiende se queda sin material contra el que probar.
      */
      await db.insert(procedureRecord).values({
        cupsCode: "890201",
        description: "Consulta de primera vez por medicina especializada",
        encounterId,
        id: crypto.randomUUID(),
        patientId: demoPatient.id,
        performedAt: startedAt,
        performerId: slot.practitionerId,
        status: "completed",
      });

      encountersCreated++;
    }

    await db.insert(appointment).values({
      id: appointmentId,
      patientId: demoPatient.id,
      practitionerId: slot.practitionerId,
      siteId: slot.siteId,
      serviceUnitId: slot.serviceUnitId,
      scheduledAt: slot.startAt,
      durationMinutes: slot.durationMinutes,
      status,
      reason: reasons[index] ?? "Consulta ambulatoria programada",
      notes:
        status === "arrived"
          ? "Paciente admitido, signos vitales registrados y en sala de espera."
          : "Escenario demostrativo integral generado por el seed.",
      encounterId,
      visitType: index % 3 === 0 ? "first_time" : "follow_up",
      cancelledAt: status === "cancelled" ? new Date() : null,
      cancelledReason:
        status === "cancelled" ? "Paciente solicitó cambio de fecha" : null,
      createdBy: SEED_USER.id,
    });
    await db
      .update(availabilitySlot)
      .set({
        status: status === "cancelled" ? "cancelled" : "booked",
        appointmentId,
        patientId: demoPatient.id,
      })
      .where(eq(availabilitySlot.id, slot.id));
    appointmentsCreated++;
  }

  log(
    "AGENDA E2E",
    `${scheduleDefinitions.length} rosters, ${generatedSlots} slots, ${appointmentsCreated} appointments and ${encountersCreated} live encounters`
  );
  return {
    appointments: appointmentsCreated,
    encounters: encountersCreated,
    schedules: scheduleDefinitions.length,
    slots: generatedSlots,
  };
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
      // Ordenes de magnitud peruanas: los valores anteriores («50000»,
      // «30000») eran pesos colombianos y, mostrados en soles, describian una
      // consulta de S/ 50 000. En una demo eso desacredita el resto de la
      // pantalla aunque el calculo este bien.
      const value = proc.cupsCode.startsWith("89") ? "120.00" : "350.00";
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
      const value = "8.50";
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
      const value = "95.00";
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

// ─── Main Seed Runner ───────────────────────────────────────────────────────

export async function runSeed(
  options: { clean?: boolean } = {}
): Promise<SeedResult> {
  log("START", "IBT HIS Platform Seed Script");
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
  await ensureSeedAdminCredential();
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
    CLINICAL_ROLES.SCHEDULING_ADMIN,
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

  for (const [index, narrative] of narratives.entries()) {
    const { stats } = await createPatientData(narrative, facility, index);
    addSeedStats(totals, stats);
  }

  const operationalDemo = await seedOperationalAmbulatoryDemo(facility);

  /*
    Despues de publicar las parrillas, no antes: la cuenta de medico exige que
    su profesional tenga agenda, y esa comprobacion solo puede hacerse cuando
    los cupos ya existen. Ver docs/arquitectura-de-roles.md §0.
  */
  await createDoctorAccounts(facility);
  await seedReferrals(facility);
  await seedLocationsAndStay(facility);
  await seedTriage(facility);
  await seedMedicationDispenses();
  totals.appointmentsCreated += operationalDemo.appointments;
  totals.encountersCreated += operationalDemo.encounters;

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
