import { mock, spyOn } from "bun:test";
import { auth } from "@wellfit-emr/auth";
import { createDb, db } from "@wellfit-emr/db";
import { user } from "@wellfit-emr/db/schema/auth";
import { eq } from "drizzle-orm";

import type { Context } from "./context";
import type { ActorAccessContext } from "./security/access-context";
import { actorFromRoleMatrix } from "./security/authorize";
import type { PatientCareSiteLink } from "./security/patient-horizontal-scope";
// biome-ignore lint/performance/noNamespaceImport: Bun's spyOn needs the module object.
import * as patientHorizontalScope from "./security/patient-horizontal-scope";
import { CLINICAL_ROLES } from "./security/permissions";

/** Drizzle-style `selectDistinct` chain for `loadPatientCareSiteLinks`. */
export function createPatientCareSiteLinksSelectDistinct(
  careLinks: PatientCareSiteLink[] = []
) {
  const where = mock(async () => careLinks);
  const innerJoin = mock(() => ({ where }));
  const from = mock(() => ({ innerJoin }));
  return mock(() => ({ from }));
}

function projectionHasKeys(
  projection: unknown,
  keys: readonly string[]
): boolean {
  if (!projection || typeof projection !== "object") {
    return false;
  }
  const projectionKeys = Object.keys(projection);
  return keys.every((key) => projectionKeys.includes(key));
}

function createLimitSelect<T>(rows: T[]) {
  const limit = mock(async () => rows);
  const where = mock(() => ({ limit }));
  const innerJoin = mock(() => ({ where }));
  const from = mock(() => ({ innerJoin, where }));
  return { from };
}

export function createEncounterAccessSelect(options?: {
  patientId?: string;
  siteId?: string;
  siteOrganizationId?: string;
}) {
  return createLimitSelect([
    {
      patientId: options?.patientId ?? "patient-id",
      siteId: options?.siteId ?? "site-id",
      siteOrganizationId: options?.siteOrganizationId ?? "test-organization-id",
    },
  ]);
}

export function createSiteOrganizationSelect(
  organizationId = "test-organization-id"
) {
  return createLimitSelect([{ organizationId }]);
}

export function createAuthorizationAwareDb<T extends object>(
  db: T,
  options?: {
    careLinks?: PatientCareSiteLink[];
    encounterPatientId?: string;
    patientExists?: boolean;
    patientId?: string;
    siteId?: string;
    siteOrganizationId?: string;
  }
): T & Pick<Context["db"], "select" | "selectDistinct"> {
  const originalSelect = (db as { select?: ReturnType<typeof mock> }).select;
  const originalInsert = (db as { insert?: ReturnType<typeof mock> }).insert;
  const patientId = options?.patientId ?? "patient-id";
  const siteId = options?.siteId ?? "site-id";
  const siteOrganizationId =
    options?.siteOrganizationId ?? "test-organization-id";

  const select = mock((projection?: unknown) => {
    if (projectionHasKeys(projection, ["patientId", "siteId"])) {
      return createEncounterAccessSelect({
        patientId: options?.encounterPatientId ?? patientId,
        siteId,
        siteOrganizationId,
      });
    }

    if (projectionHasKeys(projection, ["organizationId"])) {
      return createSiteOrganizationSelect(siteOrganizationId);
    }

    if (projectionHasKeys(projection, ["encounterId", "patientId"])) {
      return createLimitSelect([
        {
          encounterId: "encounter-id",
          patientId,
        },
      ]);
    }

    if (projectionHasKeys(projection, ["encounterType", "patientId"])) {
      return createLimitSelect([
        {
          encounterType: "clinical",
          patientId,
        },
      ]);
    }

    if (
      projectionHasKeys(projection, ["patientId"]) &&
      Object.keys(projection as object).length === 1
    ) {
      return createLimitSelect([
        { patientId: options?.encounterPatientId ?? patientId },
      ]);
    }

    if (
      projectionHasKeys(projection, ["id"]) &&
      Object.keys(projection as object).length === 1
    ) {
      return createLimitSelect(
        options?.patientExists === false ? [] : [{ id: patientId }]
      );
    }

    return originalSelect?.(projection);
  });

  const auditReturning = mock(async () => []);
  const auditValues = mock(() => ({ returning: auditReturning }));
  const insert = mock((table?: unknown) => {
    const result = originalInsert?.(table);
    if (result && typeof result === "object" && "values" in result) {
      return result;
    }
    return { values: auditValues };
  });

  return {
    ...db,
    insert,
    select,
    selectDistinct:
      ((db as { selectDistinct?: Context["db"]["selectDistinct"] })
        .selectDistinct as Context["db"]["selectDistinct"] | undefined) ??
      createPatientCareSiteLinksSelectDistinct(
        options?.careLinks ?? [{ organizationId: siteOrganizationId, siteId }]
      ),
  } as T & Pick<Context["db"], "select" | "selectDistinct">;
}

/** Patient row lookup + horizontal-scope `selectDistinct` (default: no care sites). */
export function createPatientLookupDb(
  patientId: string,
  exists = true,
  careLinks: PatientCareSiteLink[] = []
): Context["db"] {
  const limit = mock(async () => (exists ? [{ id: patientId }] : []));
  const where = mock(() => ({ limit }));
  const from = mock(() => ({ where }));
  const select = mock((projection?: unknown) => {
    if (
      projection &&
      typeof projection === "object" &&
      projection !== null &&
      "id" in projection
    ) {
      return { from };
    }
    return;
  });
  const selectDistinct = createPatientCareSiteLinksSelectDistinct(careLinks);
  const returning = mock(async () => []);
  const values = mock(() => ({ returning }));
  const insert = mock(() => ({ values }));

  return { insert, select, selectDistinct } as unknown as Context["db"];
}

/** Patient exists check + care links for `requirePatientAccess` integration-style mocks. */
export function createPatientAccessDb(options: {
  patientId: string;
  exists: boolean;
  careLinks?: PatientCareSiteLink[];
}): Context["db"] {
  return createPatientLookupDb(
    options.patientId,
    options.exists,
    options.careLinks ?? []
  );
}

export function mockPatientCareSiteLinks(links: PatientCareSiteLink[]) {
  return spyOn(
    patientHorizontalScope,
    "loadPatientCareSiteLinks"
  ).mockResolvedValue(links);
}

export interface SeedUser {
  email: string;
  id: string;
  name: string;
  role: string;
}

export const SEED_USER: SeedUser = {
  id: "seed-user-001",
  email: "seed@wellfit.local",
  name: "Seed Administrator",
  role: "admin",
};

export async function ensureSeedUserExists(
  database: typeof db = db
): Promise<SeedUser> {
  const [existing] = await database
    .select()
    .from(user)
    .where(eq(user.id, SEED_USER.id))
    .limit(1);

  if (existing) {
    return {
      email: existing.email,
      id: existing.id,
      name: existing.name,
      role: existing.role ?? "user",
    };
  }

  await database.insert(user).values({
    id: SEED_USER.id,
    email: SEED_USER.email,
    name: SEED_USER.name,
    role: SEED_USER.role,
    emailVerified: true,
    banned: false,
    banReason: null,
    banExpires: null,
    twoFactorEnabled: false,
    image: null,
  });

  return SEED_USER;
}

export function createSeedContext(database: typeof db = db): Context {
  return {
    auth,
    db: database,
    headers: new Headers(),
    session: {
      user: {
        id: SEED_USER.id,
        email: SEED_USER.email,
        name: SEED_USER.name,
        image: null,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        role: SEED_USER.role,
        banned: false,
        banReason: null,
        banExpires: null,
        twoFactorEnabled: false,
      },
    },
  } as unknown as Context;
}

/** Actor with physician matrix grants for router unit tests. */
export function physicianActorForTests(userId = "test-user-id") {
  return {
    ...actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
      siteId: null,
      userId,
    }),
    organizationId: "test-organization-id",
  };
}

export function createTestContext(
  overrides?: Partial<Omit<Context, "session">> & {
    actor?: ActorAccessContext;
    sessionUser?: Partial<{
      id: string;
      email: string;
      name: string;
      image: string | null;
      emailVerified: boolean;
      createdAt: Date;
      updatedAt: Date;
      role: string;
      banned: boolean;
      banReason: string | null;
      banExpires: Date | null;
      twoFactorEnabled: boolean;
    }>;
  }
): Context {
  const database = overrides?.db ?? createDb();

  const userId = overrides?.sessionUser?.id ?? "test-user-id";

  return {
    auth,
    db: database,
    headers: overrides?.headers ?? new Headers(),
    actor: overrides?.actor ?? physicianActorForTests(userId),
    session: {
      user: {
        id: userId,
        email: "test@wellfit.local",
        name: "Test User",
        image: null,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        role: "user",
        banned: false,
        banReason: null,
        banExpires: null,
        ...overrides?.sessionUser,
      },
    },
  } as unknown as Context;
}
