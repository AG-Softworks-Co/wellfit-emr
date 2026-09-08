import { describe, expect, mock, test } from "bun:test";

import type { db as Database } from "@ibt-his-platform/db";

import {
  getDemoUserByEmail,
  getDemoUserByPlatformRoleCode,
} from "./master-data/role-profile";
import { ensureSeedUserExists, SEED_USER } from "./test-utils";

/**
 * Las cuentas demo se identifican por id fijo, no por correo. Cuando el dominio
 * demo cambió (`wellfit` -> `ibt-his`) una base ya sembrada conservó las filas
 * anteriores: el correo que anuncian AGENTS.md y el acceso rápido del login
 * dejó de existir y nadie podía entrar, sin ningún error visible hasta el
 * intento de sesión. El seed manda sobre estas cuentas y debe reconciliarlas.
 */
function fakeDatabase(existing: Record<string, unknown> | null) {
  const set = mock(() => ({ where: mock(() => Promise.resolve()) }));
  const update = mock(() => ({ set }));
  const insert = mock(() => ({ values: mock(() => Promise.resolve()) }));
  const select = mock(() => ({
    from: () => ({
      where: () => ({ limit: () => (existing ? [existing] : []) }),
    }),
  }));

  return {
    database: { insert, select, update } as unknown as typeof Database,
    insert,
    set,
    update,
  };
}

describe("ensureSeedUserExists", () => {
  test("crea la cuenta canónica cuando no existe", async () => {
    const { database, insert, update } = fakeDatabase(null);

    const result = await ensureSeedUserExists(database);

    expect(insert).toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(result.email).toBe(SEED_USER.email);
  });

  test("reconcilia el correo heredado de un dominio demo anterior", async () => {
    const { database, set, update } = fakeDatabase({
      email: "seed@wellfit.local",
      id: SEED_USER.id,
      name: "Seed Administrator",
      role: "admin",
    });

    const result = await ensureSeedUserExists(database);

    expect(update).toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith({
      email: SEED_USER.email,
      name: SEED_USER.name,
    });
    expect(result.email).toBe(SEED_USER.email);
  });

  test("no reescribe una cuenta que ya está en canon", async () => {
    const { database, update } = fakeDatabase({
      email: SEED_USER.email,
      id: SEED_USER.id,
      name: SEED_USER.name,
      role: "admin",
    });

    const result = await ensureSeedUserExists(database);

    expect(update).not.toHaveBeenCalled();
    expect(result.email).toBe(SEED_USER.email);
  });

  test("conserva el rol que la cuenta ya tenía en base", async () => {
    const { database } = fakeDatabase({
      email: "seed@wellfit.local",
      id: SEED_USER.id,
      name: "Seed Administrator",
      role: "security_admin",
    });

    const result = await ensureSeedUserExists(database);

    expect(result.role).toBe("security_admin");
  });
});

describe("nombre visible de las cuentas demo", () => {
  test("cada rol toma su propia etiqueta, no la del administrador", () => {
    const casos = [
      ["physician@ibt-his.local", "Médico"],
      ["scheduling@ibt-his.local", "Maestro de Agenda"],
      ["billing@ibt-his.local", "Facturación"],
      ["security-admin@ibt-his.local", "Seguridad"],
    ] as const;

    for (const [email, etiqueta] of casos) {
      expect(getDemoUserByEmail(email)?.login_label).toBe(etiqueta);
    }
  });

  test("buscar por codigo de rol es ambiguo y por eso el seed usa el correo", () => {
    // `seed-admin` declara security_admin, physician, billing y
    // scheduling_admin: el primer match del catalogo gana y no es el usuario
    // que corresponde al rol.
    expect(
      getDemoUserByPlatformRoleCode("scheduling_admin")?.demo_user_id
    ).toBe("seed-admin");
    expect(getDemoUserByEmail("scheduling@ibt-his.local")?.demo_user_id).toBe(
      "scheduling-admin"
    );
  });
});
