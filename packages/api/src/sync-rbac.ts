import { db } from "@ibt-his-platform/db";

import { getExpectedRbacCounts, syncRbacMatrix } from "./security/rbac-sync";

const PREFIX = "[sync-rbac]";

function log(message: string) {
  console.log(`${PREFIX} ${message}`);
}

export async function runSyncRbac(): Promise<void> {
  const expected = getExpectedRbacCounts();
  log(
    `Syncing RBAC matrix (${expected.roles} roles, ${expected.permissions} permissions, ${expected.rolePermissions} grants)...`
  );

  const result = await syncRbacMatrix(db);

  log(
    `Permissions: ${result.permissions.inserted} inserted, ${result.permissions.updated} updated`
  );
  log(
    `Roles: ${result.roles.inserted} inserted, ${result.roles.updated} updated`
  );
  log(
    `Role permissions: ${result.rolePermissions.inserted} inserted, ${result.rolePermissions.deleted} deleted`
  );
  log("Done.");
}

if (import.meta.main) {
  runSyncRbac().catch((error: unknown) => {
    console.error(
      `${PREFIX} ERROR:`,
      error instanceof Error ? error.message : String(error)
    );
    if (error instanceof Error && error.stack) {
      console.error(error.stack);
    }
    process.exit(1);
  });
}
