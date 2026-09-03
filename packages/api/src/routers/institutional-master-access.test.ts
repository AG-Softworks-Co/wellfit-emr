import { describe, expect, mock, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
import type { ActorAccessContext } from "../security/access-context";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES, type Permission } from "../security/permissions";
import {
  createAuditAwareSelect,
  createAuditChainSelect,
  isAuditChainProjection,
  physicianActorForTests,
} from "../test-utils";
import { appRouter } from "./index";

interface MasterClient {
  facilities: {
    createSite(input: unknown): Promise<unknown>;
    deleteSite(input: unknown): Promise<unknown>;
    getPractitioner(input: unknown): Promise<unknown>;
    listSites(input: unknown): Promise<unknown>;
    updateSite(input: unknown): Promise<unknown>;
  };
  payers: {
    create(input: unknown): Promise<unknown>;
    delete(input: unknown): Promise<unknown>;
    get(input: unknown): Promise<unknown>;
    list(input: unknown): Promise<unknown>;
    searchEapb(input: unknown): Promise<unknown>;
    update(input: unknown): Promise<unknown>;
  };
  practitionerRoles: {
    create(input: unknown): Promise<unknown>;
    delete(input: unknown): Promise<unknown>;
    list(input: unknown): Promise<unknown>;
    update(input: unknown): Promise<unknown>;
  };
}

/**
 * Actor autenticado sin ningún permiso del catálogo: todo el maestro
 * institucional debe responderle FORBIDDEN (deny-by-default).
 */
function permissionlessActor(): ActorAccessContext {
  return {
    ...physicianActorForTests("no-perms-user"),
    clinicalRoleCodes: [],
    permissions: new Set<Permission>(),
  };
}

function adminActor(): ActorAccessContext {
  return actorFromRoleMatrix(CLINICAL_ROLES.SECURITY_ADMIN, {
    siteId: null,
    userId: "admin-id",
  });
}

function createMasterClient(
  db: Record<string, unknown>,
  actor: ActorAccessContext
): MasterClient {
  return createRouterClient(appRouter, {
    context: {
      auth: { api: {} },
      db,
      headers: new Headers(),
      session: { user: { id: "test-user" } },
      actor,
    } as unknown as Context,
  }) as unknown as MasterClient;
}

async function expectForbidden(
  label: string,
  promise: Promise<unknown>
): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error, label).toBeInstanceOf(ORPCError);
    expect((error as ORPCError<"FORBIDDEN", unknown>).code, label).toBe(
      "FORBIDDEN"
    );
    expect((error as ORPCError<"FORBIDDEN", unknown>).message, label).toBe(
      "Access denied."
    );
    return;
  }
  throw new Error(`Expected FORBIDDEN for ${label}`);
}

function stubDb(): Record<string, ReturnType<typeof mock>> {
  return {
    delete: mock(),
    insert: mock(),
    select: mock(),
    update: mock(),
  };
}

describe("institutional master access (lote 5.1)", () => {
  test("denies every read without patients.read nor admin.users.read", async () => {
    const client = createMasterClient(stubDb(), permissionlessActor());
    const cases: [string, Promise<unknown>][] = [
      ["facilities.listSites", client.facilities.listSites({})],
      [
        "facilities.getPractitioner",
        client.facilities.getPractitioner({ id: "p1" }),
      ],
      ["payers.list", client.payers.list({})],
      ["payers.get", client.payers.get({ id: "p1" })],
      ["practitionerRoles.list", client.practitionerRoles.list({})],
      ["payers.searchEapb", client.payers.searchEapb({ search: "salud" })],
    ];

    for (const [label, promise] of cases) {
      await expectForbidden(label, promise);
    }
  });

  test("denies every write without admin.users.manage", async () => {
    const client = createMasterClient(stubDb(), permissionlessActor());
    const cases: [string, Promise<unknown>][] = [
      [
        "facilities.createSite",
        client.facilities.createSite({
          name: "Sede",
          organizationId: "org-1",
          siteCode: "S1",
        }),
      ],
      ["facilities.updateSite", client.facilities.updateSite({ id: "s1" })],
      ["facilities.deleteSite", client.facilities.deleteSite({ id: "s1" })],
      [
        "payers.create",
        client.payers.create({ code: "X", name: "Y", payerType: "eps" }),
      ],
      [
        "payers.update",
        client.payers.update({
          code: "X",
          id: "p1",
          name: "Y",
          payerType: "eps",
          status: "active",
        }),
      ],
      ["payers.delete", client.payers.delete({ id: "p1" })],
      [
        "practitionerRoles.create",
        client.practitionerRoles.create({
          organizationId: "org-1",
          practitionerId: "pr-1",
          roleCode: "MEDGEN",
          startAt: new Date("2026-01-01T00:00:00.000Z"),
        }),
      ],
      [
        "practitionerRoles.update",
        client.practitionerRoles.update({
          id: "r1",
          organizationId: "org-1",
          practitionerId: "pr-1",
          roleCode: "MEDGEN",
          startAt: new Date("2026-01-01T00:00:00.000Z"),
        }),
      ],
      [
        "practitionerRoles.delete",
        client.practitionerRoles.delete({ id: "r1" }),
      ],
    ];

    for (const [label, promise] of cases) {
      await expectForbidden(label, promise);
    }
  });

  test("denies writes to operational roles holding only patients.read", async () => {
    const client = createMasterClient(
      stubDb(),
      physicianActorForTests("physician-id")
    );

    await expectForbidden(
      "practitionerRoles.create as physician",
      client.practitionerRoles.create({
        organizationId: "org-1",
        practitionerId: "pr-1",
        roleCode: "MEDGEN",
        startAt: new Date("2026-01-01T00:00:00.000Z"),
      })
    );
    await expectForbidden(
      "payers.delete as physician",
      client.payers.delete({ id: "p1" })
    );
  });

  test("denies master reads to patient_portal-only (portal lee su expediente, no el maestro)", async () => {
    const portal = actorFromRoleMatrix(CLINICAL_ROLES.PATIENT_PORTAL, {
      userId: "portal-user",
    });
    const client = createMasterClient(stubDb(), portal);
    const cases: [string, Promise<unknown>][] = [
      ["facilities.listSites as portal", client.facilities.listSites({})],
      [
        "facilities.getPractitioner as portal",
        client.facilities.getPractitioner({ id: "p1" }),
      ],
      ["payers.list as portal", client.payers.list({})],
      ["payers.get as portal", client.payers.get({ id: "p1" })],
      [
        "payers.searchEapb as portal",
        client.payers.searchEapb({ search: "salud" }),
      ],
      ["practitionerRoles.list as portal", client.practitionerRoles.list({})],
    ];

    for (const [label, promise] of cases) {
      await expectForbidden(label, promise);
    }
  });

  test("allows reads through either union branch", async () => {
    const siteRow = {
      address: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      id: "site-1",
      municipalityCode: null,
      name: "Sede Norte",
      organizationId: "org-1",
      siteCode: "N1",
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    };
    const rowsOffset = mock(async () => [siteRow]);
    const rowsLimit = mock(() => ({ offset: rowsOffset }));
    const rowsOrderBy = mock(() => ({ limit: rowsLimit }));
    const rowsWhere = mock(() => ({ orderBy: rowsOrderBy }));
    const rowsFrom = mock(() => ({ where: rowsWhere }));
    const countWhere = mock(async () => [{ value: 1 }]);
    const countFrom = mock(() => ({ where: countWhere }));
    const select = mock((projection?: unknown) =>
      projection ? { from: countFrom } : { from: rowsFrom }
    );

    // Rama operativa: physician lee por `patients.read`.
    const physicianClient = createMasterClient(
      { insert: mock(), select, update: mock() },
      physicianActorForTests("physician-id")
    );
    const physicianResult = (await physicianClient.facilities.listSites(
      {}
    )) as { sites: unknown[]; total: number };
    expect(physicianResult.sites).toEqual([siteRow]);
    expect(physicianResult.total).toBe(1);

    // Rama administración: security_admin lee por `admin.users.read`.
    const adminClient = createMasterClient(
      { insert: mock(), select, update: mock() },
      adminActor()
    );
    const adminResult = (await adminClient.facilities.listSites({})) as {
      sites: unknown[];
      total: number;
    };
    expect(adminResult.sites).toEqual([siteRow]);
  });
});

describe("payer EAPB catalog validation (lote 5.4)", () => {
  const payerRow = {
    code: "EPS001",
    id: "payer-1",
    name: "EAPB Demo",
    payerType: "eps",
    status: "active",
  };

  function createRipsSelect(rows: unknown[]) {
    const limit = mock(async () => rows);
    const where = mock(() => ({ limit }));
    const from = mock(() => ({ where }));
    return mock((projection?: unknown) => {
      if (isAuditChainProjection(projection)) {
        return createAuditChainSelect();
      }
      if (
        projection &&
        typeof projection === "object" &&
        "description" in projection
      ) {
        return { from };
      }
      throw new Error("unexpected select projection in payer test");
    });
  }

  function createPayerInsert() {
    const returning = mock(async () => [payerRow]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    return { insert, values };
  }

  async function expectBadRequest(promise: Promise<unknown>): Promise<void> {
    try {
      await promise;
      throw new Error("Expected BAD_REQUEST");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  }

  test("rejects health-system payer with unknown EAPB code", async () => {
    const { insert } = createPayerInsert();
    const select = createRipsSelect([]);
    const client = createMasterClient({ insert, select }, adminActor());

    await expectBadRequest(
      client.payers.create({ code: "NOEXISTE", name: "X", payerType: "eps" })
    );
    expect(insert).not.toHaveBeenCalled();
  });

  test("accepts health-system payer with catalog code", async () => {
    const { insert, values } = createPayerInsert();
    const select = createRipsSelect([
      {
        code: "EPS001",
        description: null,
        enabled: true,
        extraData: null,
        name: "EAPB Demo",
      },
    ]);
    const client = createMasterClient({ insert, select }, adminActor());

    const result = await client.payers.create({
      code: "EPS001",
      name: "EAPB Demo",
      payerType: "EPS",
    });

    expect(result).toEqual(payerRow);
    expect(values).toHaveBeenCalled();
  });

  test("skips catalog check for non-health-system payer types", async () => {
    const { insert } = createPayerInsert();
    const businessSelect = mock();
    const select = createAuditAwareSelect(businessSelect);
    const client = createMasterClient({ insert, select }, adminActor());

    await client.payers.create({
      code: "LIBRE",
      name: "Particular",
      payerType: "particular",
    });

    expect(insert).toHaveBeenCalled();
    expect(businessSelect).not.toHaveBeenCalled();
  });

  test("validates code on update", async () => {
    const { insert } = createPayerInsert();
    const select = createRipsSelect([]);
    const update = mock();
    const client = createMasterClient({ insert, select, update }, adminActor());

    await expectBadRequest(
      client.payers.update({
        code: "NOEXISTE",
        id: "payer-1",
        name: "X",
        payerType: "eps",
        status: "active",
      })
    );
    expect(update).not.toHaveBeenCalled();
  });

  test("searchEapb returns catalog options with NIT", async () => {
    const limit = mock(async () => [
      {
        code: "EPS001",
        extraData: { Extra_V: "900123456-4" },
        name: "EAPB Demo",
      },
      { code: "EPS002", extraData: null, name: "Otra EAPB" },
    ]);
    const orderBy = mock(() => ({ limit }));
    const where = mock(() => ({ orderBy }));
    const from = mock(() => ({ where }));
    const select = mock(() => ({ from }));
    const client = createMasterClient(
      { insert: mock(), select },
      physicianActorForTests("physician-id")
    );

    const result = (await client.payers.searchEapb({
      search: "eapb",
    })) as {
      items: { code: string; name: string; nit: string | null }[];
    };

    expect(result.items).toEqual([
      { code: "EPS001", name: "EAPB Demo", nit: "900123456-4" },
      { code: "EPS002", name: "Otra EAPB", nit: null },
    ]);
  });

  test("searchEapb sanea los comodines de LIKE del input", async () => {
    const limit = mock(async () => []);
    const orderBy = mock(() => ({ limit }));
    const where = mock((_condition: unknown) => ({ orderBy }));
    const from = mock(() => ({ where }));
    const select = mock(() => ({ from }));
    const client = createMasterClient(
      { insert: mock(), select },
      physicianActorForTests("physician-id")
    );

    await client.payers.searchEapb({ search: "EPS%_\\" });

    const condition = where.mock.calls[0]?.[0];
    expect(condition).toBeDefined();
    const strings: string[] = [];
    const seen = new Set<object>();
    const walk = (node: unknown): void => {
      if (node === null || typeof node !== "object") {
        if (typeof node === "string") {
          strings.push(node);
        }
        return;
      }
      if (seen.has(node)) {
        return;
      }
      seen.add(node);
      const record = node as Record<string, unknown>;
      const chunks = record.queryChunks ?? record.chunks;
      if (Array.isArray(chunks)) {
        for (const chunk of chunks) {
          walk(chunk);
        }
        return;
      }
      if (typeof record.value === "string") {
        strings.push(record.value);
      } else if (Array.isArray(record.value)) {
        for (const item of record.value) {
          if (typeof item === "string") {
            strings.push(item);
          }
        }
      }
    };
    walk(condition);
    // «EPS%_\» saneado → «EPS», término LIKE «%EPS%»: sin comodines del usuario.
    expect(strings.some((value) => value === "%EPS%")).toBe(true);
    expect(strings.some((value) => value.includes("%_\\"))).toBe(false);
  });

  test("searchEapb devuelve vacío sin consultar cuando solo hay comodines", async () => {
    const select = mock();
    const client = createMasterClient(
      { insert: mock(), select },
      physicianActorForTests("physician-id")
    );

    const result = (await client.payers.searchEapb({ search: "%%" })) as {
      items: unknown[];
    };

    expect(result.items).toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });
});
