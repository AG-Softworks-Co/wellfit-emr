import { describe, expect, mock, test } from "bun:test";
import { createRouterClient } from "@orpc/server";

import type { Context } from "../context";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES } from "../security/permissions";
import { appRouter } from "./index";

interface FacilitiesClient {
  facilities: {
    createOrganization(input: unknown): Promise<unknown>;
    createPractitioner(input: unknown): Promise<unknown>;
    createSite(input: unknown): Promise<unknown>;
    listPractitioners(input: unknown): Promise<unknown>;
    listServiceUnits(input: unknown): Promise<unknown>;
  };
}

interface MockDb {
  insert: ReturnType<typeof mock>;
  select: ReturnType<typeof mock>;
  update: ReturnType<typeof mock>;
}

interface MockWithCalls {
  mock: {
    calls: unknown[][];
  };
}

/*
  El RUC es ficticio pero tiene la forma real: once digitos empezando por 20,
  que es el prefijo de las personas juridicas. Antes esta ficha llevaba
  "900123456" bajo el nombre `taxId` —un NIT colombiano de nueve digitos— y la
  prueba pasaba porque nadie comprobaba nada.
*/
const organizationRecord = {
  createdAt: new Date("2026-04-23T00:00:00.000Z"),
  id: "organization-id",
  name: "Complejo Demo IBT HIS",
  status: "active",
  ruc: "20100000001",
  updatedAt: new Date("2026-04-23T00:00:00.000Z"),
};

const siteRecord = {
  address: null,
  createdAt: new Date("2026-04-23T00:00:00.000Z"),
  id: "site-id",
  ipressCode: "00018580",
  name: "Sede Norte",
  organizationId: "organization-id",
  siteCode: "SN",
  ubigeoCode: "150143",
  updatedAt: new Date("2026-04-23T00:00:00.000Z"),
};

const practitionerRecord = {
  active: true,
  createdAt: new Date("2026-04-23T00:00:00.000Z"),
  documentNumber: "45678912",
  documentType: "DNI",
  fullName: "Ada Lovelace",
  id: "practitioner-id",
  professionalCollege: "CMP",
  professionalRegistryNumber: "30001",
  professionalType: "physician",
  updatedAt: new Date("2026-04-23T00:00:00.000Z"),
};

function createMockContext(
  db: MockDb,
  roleCode: string = CLINICAL_ROLES.SECURITY_ADMIN
): Context {
  return {
    auth: {
      api: {},
    },
    db,
    headers: new Headers(),
    actor: actorFromRoleMatrix(roleCode, {
      siteId: null,
      userId: "admin-id",
    }),
    session: {
      user: {
        id: "admin-id",
      },
    },
  } as unknown as Context;
}

function createFacilitiesClient(
  db: MockDb,
  roleCode?: string
): FacilitiesClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db, roleCode),
  }) as unknown as FacilitiesClient;
}

function createInsertDb(returnedRows: unknown[]) {
  const returning = mock(async () => returnedRows);
  const values = mock(() => ({ returning }));
  const insert = mock(() => ({ values }));

  return {
    db: {
      insert,
      select: mock(),
      update: mock(),
    },
    values,
  };
}

const ACCESS_DENIED = /Access denied/;

const RUC_MALFORMADO = /RUC mal formado/;
const UBIGEO_DESCONOCIDO = /UBIGEO no reconocida/;
const IPRESS_MALFORMADO = /Codigo IPRESS mal formado/;

describe("facilitiesRouter", () => {
  test("creates organizations with default active status", async () => {
    const { db, values } = createInsertDb([organizationRecord]);
    const client = createFacilitiesClient(db);

    const result = await client.facilities.createOrganization({
      name: "Complejo Demo IBT HIS",
      ruc: "20100000001",
    });
    const insertedValue = (values as MockWithCalls).mock.calls.at(0)?.at(0) as
      | { id?: unknown }
      | undefined;

    expect(result).toEqual(organizationRecord);
    expect(insertedValue).toMatchObject({
      name: "Complejo Demo IBT HIS",
      status: "active",
      ruc: "20100000001",
    });
    expect(typeof insertedValue?.id).toBe("string");
  });

  test("creates practitioners", async () => {
    const { db, values } = createInsertDb([practitionerRecord]);
    const client = createFacilitiesClient(db);

    const result = await client.facilities.createPractitioner({
      documentNumber: "45678912",
      documentType: "DNI",
      fullName: "Ada Lovelace",
      professionalCollege: "CMP",
      professionalRegistryNumber: "30001",
    });
    const insertedValue = (values as MockWithCalls).mock.calls.at(0)?.at(0);

    expect(result).toEqual(practitionerRecord);
    expect(insertedValue).toMatchObject({
      active: true,
      documentNumber: "45678912",
      documentType: "DNI",
      fullName: "Ada Lovelace",
      professionalCollege: "CMP",
      professionalRegistryNumber: "30001",
    });
  });

  test("lists practitioners with pagination metadata", async () => {
    const practitionerOffset = mock(async () => [practitionerRecord]);
    const practitionerLimit = mock(() => ({ offset: practitionerOffset }));
    const orderBy = mock(() => ({ limit: practitionerLimit }));
    const practitionerWhere = mock(() => ({ orderBy }));
    const practitionerFrom = mock(() => ({ where: practitionerWhere }));
    const totalWhere = mock(async () => [{ value: 1 }]);
    const totalFrom = mock(() => ({ where: totalWhere }));
    const select = mock((projection?: unknown) => {
      if (projection) {
        return { from: totalFrom };
      }

      return { from: practitionerFrom };
    });
    const client = createFacilitiesClient({
      insert: mock(),
      select,
      update: mock(),
    });

    const result = await client.facilities.listPractitioners({
      limit: 10,
      offset: 20,
      search: "Ada",
    });

    expect(result).toEqual({
      limit: 10,
      offset: 20,
      practitioners: [practitionerRecord],
      total: 1,
    });
    expect(practitionerLimit).toHaveBeenCalledWith(10);
    expect(practitionerOffset).toHaveBeenCalledWith(20);
    expect(totalWhere).toHaveBeenCalled();
  });

  test("lists service units scoped by site", async () => {
    const offset = mock(async () => []);
    const limit = mock(() => ({ offset }));
    const orderBy = mock(() => ({ limit }));
    const where = mock(() => ({ orderBy }));
    const from = mock(() => ({ where }));
    const totalWhere = mock(async () => [{ value: 0 }]);
    const totalFrom = mock(() => ({ where: totalWhere }));
    const select = mock((projection?: unknown) => {
      if (projection) {
        return { from: totalFrom };
      }

      return { from };
    });
    const client = createFacilitiesClient({
      insert: mock(),
      select,
      update: mock(),
    });

    const result = await client.facilities.listServiceUnits({
      siteId: "site-id",
    });

    expect(result).toEqual({
      limit: 50,
      offset: 0,
      serviceUnits: [],
      total: 0,
    });
    expect(where).toHaveBeenCalled();
  });

  /**
   * El maestro institucional dejo de ser accesible a cualquier sesion
   * autenticada. La lectura la conservan los roles asistenciales porque la
   * necesitan (selector de sede, profesional en la agenda); la escritura es un
   * acto administrativo y solo la tiene `security_admin`.
   */
  describe("control de acceso", () => {
    const writeInput = {
      documentNumber: "45678912",
      documentType: "DNI",
      fullName: "Ada Lovelace",
    };

    test("recepcion supera el permiso de lectura del maestro", async () => {
      // Llega al handler (falla despues, al consultar el mock vacio de db):
      // lo que se comprueba aqui es que NO se rechaza por permisos.
      const client = createFacilitiesClient(
        { insert: mock(), select: mock(), update: mock() },
        CLINICAL_ROLES.RECEPTION
      );

      await expect(client.facilities.listPractitioners({})).rejects.not.toThrow(
        ACCESS_DENIED
      );
    });

    test("recepcion no puede registrar profesionales", async () => {
      const client = createFacilitiesClient(
        { insert: mock(), select: mock(), update: mock() },
        CLINICAL_ROLES.RECEPTION
      );

      await expect(
        client.facilities.createPractitioner(writeInput)
      ).rejects.toThrow(ACCESS_DENIED);
    });

    test("un medico no puede crear sedes", async () => {
      const client = createFacilitiesClient(
        { insert: mock(), select: mock(), update: mock() },
        CLINICAL_ROLES.PHYSICIAN
      );

      await expect(
        client.facilities.createSite({
          name: "Sede Norte",
          organizationId: "organization-id",
        })
      ).rejects.toThrow(ACCESS_DENIED);
    });

    test("el portal del paciente no puede ni leer el maestro", async () => {
      const client = createFacilitiesClient(
        { insert: mock(), select: mock(), update: mock() },
        CLINICAL_ROLES.PATIENT_PORTAL
      );

      await expect(client.facilities.listPractitioners({})).rejects.toThrow(
        ACCESS_DENIED
      );
    });
  });

  /*
    Estas cuatro no comprueban que algo funcione: comprueban que algo NO se
    puede hacer. Si alguien retira las validaciones de `facilities.ts`, aqui es
    donde se entera, y no en una IPRESS con un codigo que SUSALUD no reconoce.
  */
  describe("no se cuela un identificador de otro pais", () => {
    test("un NIT colombiano de nueve digitos no pasa por RUC", async () => {
      const { db } = createInsertDb([organizationRecord]);
      const client = createFacilitiesClient(db);

      await expect(
        client.facilities.createOrganization({
          name: "Complejo Demo IBT HIS",
          ruc: "900123456",
        })
      ).rejects.toThrow(RUC_MALFORMADO);
    });

    test("un RUC con prefijo inexistente no pasa", async () => {
      const { db } = createInsertDb([organizationRecord]);
      const client = createFacilitiesClient(db);

      await expect(
        client.facilities.createOrganization({
          name: "Complejo Demo IBT HIS",
          ruc: "99100000001",
        })
      ).rejects.toThrow(RUC_MALFORMADO);
    });

    test("un UBIGEO que no esta en el padron del INEI no pasa", async () => {
      const { db } = createInsertDb([siteRecord]);
      const client = createFacilitiesClient(db);

      await expect(
        client.facilities.createSite({
          name: "Sede Norte",
          organizationId: "organization-id",
          siteCode: "SN",
          // 05001 es MEDELLIN en la DIVIPOLA colombiana. En el UBIGEO peruano
          // no existe, y esta es la prueba de que no vuelve a colarse.
          ubigeoCode: "05001",
        })
      ).rejects.toThrow(UBIGEO_DESCONOCIDO);
    });

    test("un codigo IPRESS que no tiene ocho digitos no pasa", async () => {
      const { db } = createInsertDb([siteRecord]);
      const client = createFacilitiesClient(db);

      await expect(
        client.facilities.createSite({
          name: "Sede Norte",
          organizationId: "organization-id",
          siteCode: "SN",
          ipressCode: "123456",
        })
      ).rejects.toThrow(IPRESS_MALFORMADO);
    });
  });
});
