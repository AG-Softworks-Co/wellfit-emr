import { afterEach, describe, expect, test } from "bun:test";
import { unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clinicalRole,
  permission,
  rolePermission,
} from "@ibt-his-platform/db/schema/clinical";
import { createClient } from "@libsql/client";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import {
  ALL_PERMISSIONS,
  CLINICAL_ROLES,
  type ClinicalRole,
  PERMISSIONS,
  ROLE_PERMISSION_MATRIX,
  roleHasPermissionCode,
} from "./permissions";
import type { RbacDatabase } from "./rbac-sync";
import {
  clinicalRoleId,
  getExpectedRbacCounts,
  permissionDisplayName,
  permissionId,
  rolePermissionId,
  syncRbacMatrix,
} from "./rbac-sync";

describe("rbac-sync catalog helpers", () => {
  test("expected counts match static matrix", () => {
    const expected = getExpectedRbacCounts();
    expect(expected.permissions).toBe(ALL_PERMISSIONS.length);
    expect(expected.roles).toBe(Object.values(CLINICAL_ROLES).length);

    const grants = Object.values(ROLE_PERMISSION_MATRIX).reduce(
      (sum, codes) => sum + codes.length,
      0
    );
    expect(expected.rolePermissions).toBe(grants);
  });

  test("deterministic ids and display names", () => {
    expect(clinicalRoleId(CLINICAL_ROLES.PHYSICIAN)).toBe(
      "rbac-role:physician"
    );
    expect(permissionId(PERMISSIONS.PATIENTS_READ)).toBe(
      "rbac-perm:patients.read"
    );
    expect(
      rolePermissionId(CLINICAL_ROLES.BILLING, PERMISSIONS.RIPS_EXPORT)
    ).toBe("rbac-rp:billing:rips.export");
    expect(permissionDisplayName(PERMISSIONS.PATIENTS_READ)).toBe(
      "Pacientes — lectura"
    );
  });
});

const isolatedDbPaths: string[] = [];

async function createIsolatedRbacDatabase(): Promise<RbacDatabase> {
  const dbPath = join(tmpdir(), `ibt-his-rbac-sync-${crypto.randomUUID()}.db`);
  isolatedDbPaths.push(dbPath);

  const client = createClient({ url: `file:${dbPath}` });
  const ddl = [
    `CREATE TABLE clinical_role (
      id text PRIMARY KEY NOT NULL,
      code text NOT NULL,
      name text NOT NULL,
      scope text NOT NULL
    )`,
    "CREATE UNIQUE INDEX clinical_role_code_unique ON clinical_role (code)",
    `CREATE TABLE permission (
      id text PRIMARY KEY NOT NULL,
      code text NOT NULL,
      name text NOT NULL
    )`,
    "CREATE UNIQUE INDEX permission_code_unique ON permission (code)",
    `CREATE TABLE role_permission (
      id text PRIMARY KEY NOT NULL,
      role_id text NOT NULL,
      permission_id text NOT NULL,
      FOREIGN KEY (role_id) REFERENCES clinical_role(id),
      FOREIGN KEY (permission_id) REFERENCES permission(id)
    )`,
    "CREATE UNIQUE INDEX role_permission_unique_idx ON role_permission (role_id, permission_id)",
  ];

  for (const statement of ddl) {
    await client.execute(statement);
  }

  return drizzle({
    client,
    schema: { clinicalRole, permission, rolePermission },
  }) as RbacDatabase;
}

describe("rbac-sync integration", () => {
  afterEach(() => {
    for (const dbPath of isolatedDbPaths.splice(0)) {
      try {
        unlinkSync(dbPath);
      } catch {
        // ignore cleanup errors in tests
      }
    }
  });

  test("second run produces no drift", async () => {
    const database = await createIsolatedRbacDatabase();
    const expected = getExpectedRbacCounts();

    await syncRbacMatrix(database);
    const second = await syncRbacMatrix(database);

    expect(second.permissions).toEqual({ inserted: 0, updated: 0 });
    expect(second.roles).toEqual({ inserted: 0, updated: 0 });
    expect(second.rolePermissions).toEqual({ inserted: 0, deleted: 0 });

    const permissionCodes = await database
      .select({ code: permission.code })
      .from(permission);
    const roleCodes = await database
      .select({ code: clinicalRole.code })
      .from(clinicalRole);
    const managedRoleIds = (
      Object.values(CLINICAL_ROLES) as ClinicalRole[]
    ).map(clinicalRoleId);
    const grants = await database
      .select({
        roleId: rolePermission.roleId,
        code: permission.code,
      })
      .from(rolePermission)
      .innerJoin(permission, eq(rolePermission.permissionId, permission.id))
      .where(inArray(rolePermission.roleId, managedRoleIds));

    expect(permissionCodes.map((row) => row.code).sort()).toEqual(
      [...ALL_PERMISSIONS].sort()
    );
    expect(roleCodes.map((row) => row.code).sort()).toEqual(
      [...Object.values(CLINICAL_ROLES)].sort()
    );
    expect(grants).toHaveLength(expected.rolePermissions);

    const physicianRoleId = clinicalRoleId(CLINICAL_ROLES.PHYSICIAN);
    const physicianGrants = await database
      .select({ code: permission.code })
      .from(rolePermission)
      .innerJoin(permission, eq(rolePermission.permissionId, permission.id))
      .where(eq(rolePermission.roleId, physicianRoleId));

    for (const grant of physicianGrants) {
      expect(roleHasPermissionCode(CLINICAL_ROLES.PHYSICIAN, grant.code)).toBe(
        true
      );
    }
  });

  test("preserves existing catalog ids and upgrades legacy grant ids in one run", async () => {
    const database = await createIsolatedRbacDatabase();
    const legacyRoleId = "legacy-role-physician";
    const legacyPermissionId = "legacy-perm-patients-read";
    const legacyGrantId = "legacy-grant-physician-patients-read";

    await database.insert(clinicalRole).values({
      id: legacyRoleId,
      code: CLINICAL_ROLES.PHYSICIAN,
      name: "Legacy physician",
      scope: "site",
    });
    await database.insert(permission).values({
      id: legacyPermissionId,
      code: PERMISSIONS.PATIENTS_READ,
      name: "Legacy patients read",
    });
    await database.insert(rolePermission).values({
      id: legacyGrantId,
      roleId: legacyRoleId,
      permissionId: legacyPermissionId,
    });

    await syncRbacMatrix(database);

    const upgradedGrant = await database
      .select({
        id: rolePermission.id,
        roleId: rolePermission.roleId,
        permissionId: rolePermission.permissionId,
      })
      .from(rolePermission)
      .where(
        eq(
          rolePermission.id,
          rolePermissionId(CLINICAL_ROLES.PHYSICIAN, PERMISSIONS.PATIENTS_READ)
        )
      );

    expect(upgradedGrant).toEqual([
      {
        id: rolePermissionId(
          CLINICAL_ROLES.PHYSICIAN,
          PERMISSIONS.PATIENTS_READ
        ),
        roleId: legacyRoleId,
        permissionId: legacyPermissionId,
      },
    ]);

    const physicianGrants = await database
      .select({ code: permission.code })
      .from(rolePermission)
      .innerJoin(permission, eq(rolePermission.permissionId, permission.id))
      .where(eq(rolePermission.roleId, legacyRoleId));

    for (const expectedGrant of ROLE_PERMISSION_MATRIX[
      CLINICAL_ROLES.PHYSICIAN
    ]) {
      expect(physicianGrants.some((row) => row.code === expectedGrant)).toBe(
        true
      );
    }
  });
});
