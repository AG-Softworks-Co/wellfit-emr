import { mock, spyOn } from "bun:test";
import { auth } from "@ibt-his-platform/auth";
import { createDb, db } from "@ibt-his-platform/db";
import { user } from "@ibt-his-platform/db/schema/auth";
import { auditEvent } from "@ibt-his-platform/db/schema/clinical";
import { eq } from "drizzle-orm";

import type { Context } from "./context";
import type { ActorAccessContext } from "./security/access-context";
import { actorFromRoleMatrix } from "./security/authorize";
import type { PatientCareSiteLink } from "./security/patient-horizontal-scope";
// biome-ignore lint/performance/noNamespaceImport: Bun's spyOn needs the module object.
import * as patientHorizontalScope from "./security/patient-horizontal-scope";
import { CLINICAL_ROLES } from "./security/permissions";

/** Fire-and-forget audit writes need a real tick on slower CI runners. */
export async function flushAsyncAuditWork(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 50));
}

/** Drizzle-style `selectDistinct` chain for `loadPatientCareSiteLinks`. */
export function createPatientCareSiteLinksSelectDistinct(
  careLinks: PatientCareSiteLink[] = []
) {
  const where = mock(async () => careLinks);
  const innerJoin = mock(() => ({ where }));
  const from = mock(() => ({ innerJoin }));
  return mock(() => ({ from }));
}

/**
 * Numero de columnas por encima del cual una proyeccion ya no es una busqueda
 * de autorizacion, sino una consulta de datos.
 */
const AUTHORIZATION_PROJECTION_MAX_KEYS = 4;

/**
 * Reconoce una proyeccion de autorizacion por sus claves.
 *
 * Las busquedas de autorizacion son estrechas —dos o tres columnas para saber
 * de quien es el episodio—. El listado de atenciones selecciona veinte, y con
 * la comparacion anterior («las contiene») este doble lo secuestraba por
 * coincidir en `patientId` y `siteId`, devolviendole una cadena que no encajaba.
 * Un doble que responde a consultas que no son suyas produce fallos que no se
 * parecen en nada a su causa.
 */
function projectionHasKeys(
  projection: unknown,
  keys: readonly string[]
): boolean {
  if (!projection || typeof projection !== "object") {
    return false;
  }
  const projectionKeys = Object.keys(projection);
  if (projectionKeys.length > AUTHORIZATION_PROJECTION_MAX_KEYS) {
    return false;
  }
  return keys.every((key) => projectionKeys.includes(key));
}

export function isAuditChainProjection(projection: unknown): boolean {
  return projectionHasKeys(projection, ["chainHash", "seq"]);
}

function createLimitSelect<T>(rows: T[]) {
  const limit = mock(async () => rows);
  const orderBy = mock(() => ({ limit }));
  const where = mock(() => ({ limit, orderBy }));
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

export function createAuditChainSelect(
  rows: { chainHash: string | null; seq: number }[] = []
) {
  const limit = async () => rows;
  const orderBy = () => ({ limit });
  const where = () => ({ orderBy });
  const from = () => ({ where, orderBy });
  return {
    from,
  };
}

export function createAuditAwareSelect(
  select: (projection?: unknown) => unknown
): ReturnType<typeof mock> {
  return mock((projection?: unknown) => {
    if (isAuditChainProjection(projection)) {
      return createAuditChainSelect();
    }
    return select(projection);
  });
}

export function createAuditInsertCapture(returningRow?: unknown) {
  const captured: unknown[] = [];
  const auditReturning = mock(async () =>
    returningRow === undefined ? [] : [returningRow]
  );
  const auditValues = mock((payload: unknown) => {
    captured.push(payload);
    return { returning: auditReturning };
  });
  const insert = mock(() => ({ values: auditValues }));

  return { auditReturning, auditValues, captured, insert };
}

export function createAuditAwareInsert(
  insert?: ReturnType<typeof mock>
): ReturnType<typeof mock> {
  const auditReturning = mock(async () => []);
  const auditValues = mock(() => ({ returning: auditReturning }));

  return mock((table?: unknown) => {
    const result = insert?.(table);
    if (result && typeof result === "object" && "values" in result) {
      return result;
    }

    if (table === auditEvent) {
      return { values: auditValues };
    }

    return { values: auditValues };
  });
}

function resolveSelectMock(
  projection: unknown,
  options: {
    encounterPatientId?: string;
    originalSelect?: ReturnType<typeof mock>;
    patientExists?: boolean;
    patientId: string;
    siteId: string;
    siteOrganizationId: string;
  }
) {
  if (projectionHasKeys(projection, ["patientId", "siteId"])) {
    return createEncounterAccessSelect({
      patientId: options.encounterPatientId ?? options.patientId,
      siteId: options.siteId,
      siteOrganizationId: options.siteOrganizationId,
    });
  }

  // Cadena de revisiones de un registro clinico: sin revisiones previas, la
  // siguiente es la numero 1. Es el estado que ve un `create`.
  if (projectionHasKeys(projection, ["hashSha256", "revisionNo"])) {
    return createLimitSelect([]);
  }

  if (projectionHasKeys(projection, ["organizationId"])) {
    return createSiteOrganizationSelect(options.siteOrganizationId);
  }

  if (projectionHasKeys(projection, ["encounterId", "patientId"])) {
    return createLimitSelect([
      {
        encounterId: "encounter-id",
        patientId: options.patientId,
      },
    ]);
  }

  if (projectionHasKeys(projection, ["encounterType", "patientId"])) {
    return createLimitSelect([
      {
        encounterType: "clinical",
        patientId: options.patientId,
      },
    ]);
  }

  if (
    projectionHasKeys(projection, ["patientId"]) &&
    Object.keys(projection as object).length === 1
  ) {
    return createLimitSelect([
      { patientId: options.encounterPatientId ?? options.patientId },
    ]);
  }

  if (
    projectionHasKeys(projection, ["id"]) &&
    Object.keys(projection as object).length === 1
  ) {
    return createLimitSelect(
      options.patientExists === false ? [] : [{ id: options.patientId }]
    );
  }

  if (isAuditChainProjection(projection)) {
    return createAuditChainSelect();
  }

  if (options.originalSelect) {
    return options.originalSelect(projection);
  }

  const offset = mock(async () => []);
  const limit = mock(() => ({ offset }));
  const orderBy = mock(() => ({ limit }));
  const where = mock(() => ({ limit, orderBy }));
  return {
    from: mock(() => ({ limit, orderBy, where })),
  };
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

  const select = mock((projection?: unknown) =>
    resolveSelectMock(projection, {
      encounterPatientId: options?.encounterPatientId,
      originalSelect,
      patientExists: options?.patientExists,
      patientId,
      siteId,
      siteOrganizationId,
    })
  );

  const insert = createAuditAwareInsert(originalInsert);

  const result = {
    ...db,
    insert,
    /**
     * Ejecuta la devolucion de llamada con el mismo doble.
     *
     * Los routers escriben la fila y su revision dentro de una transaccion. Aqui
     * no se simula el rollback — eso lo cubren las pruebas de integracion contra
     * SQLite real; lo que este doble necesita es que `tx` sea utilizable.
     */
    transaction:
      (db as { transaction?: Context["db"]["transaction"] }).transaction ??
      ((<R>(callback: (tx: unknown) => Promise<R>): Promise<R> =>
        callback(result)) as unknown as Context["db"]["transaction"]),
    select,
    selectDistinct:
      ((db as { selectDistinct?: Context["db"]["selectDistinct"] })
        .selectDistinct as Context["db"]["selectDistinct"] | undefined) ??
      createPatientCareSiteLinksSelectDistinct(
        options?.careLinks ?? [{ organizationId: siteOrganizationId, siteId }]
      ),
  } as T & Pick<Context["db"], "select" | "selectDistinct" | "transaction">;

  return result;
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
    if (isAuditChainProjection(projection)) {
      return createAuditChainSelect();
    }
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

  // SAFETY: mock Drizzle db — only the methods authorization mocks need are implemented.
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
  email: "seed@ibt-his.local",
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
    /*
      La cuenta se identifica por id fijo, no por correo, asi que un cambio del
      dominio demo (wellfit -> ibt-his) dejaba la fila anterior intacta: el
      correo que anuncian los documentos y el acceso rapido del login ya no
      existia en base y nadie podia entrar — sin ningun error visible hasta el
      intento de sesion. El seed es la fuente de verdad de esta cuenta, asi que
      reconcilia lo que haya derivado.
    */
    if (
      existing.email !== SEED_USER.email ||
      existing.name !== SEED_USER.name
    ) {
      await database
        .update(user)
        .set({ email: SEED_USER.email, name: SEED_USER.name })
        .where(eq(user.id, SEED_USER.id));
      return { ...SEED_USER, role: existing.role ?? SEED_USER.role };
    }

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
  // SAFETY: synthetic session satisfies Better Auth's user shape for router middleware only.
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
        // Seed user holds security_admin (MFA-required role); mark 2FA so
        // privileged routes (ihceBundles) pass requireMfaForPrivilegedAction.
        twoFactorEnabled: true,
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

  // SAFETY: synthetic session satisfies Better Auth's user shape for router middleware only.
  return {
    auth,
    db: database,
    headers: overrides?.headers ?? new Headers(),
    actor: overrides?.actor ?? physicianActorForTests(userId),
    session: {
      user: {
        id: userId,
        email: "test@ibt-his.local",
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
