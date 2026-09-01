import { describe, expect, mock, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES } from "../security/permissions";
import { appRouter } from "./index";

interface ClinicalDocumentsClient {
  clinicalDocuments: {
    list(input: unknown): Promise<unknown>;
  };
}

interface MockDb {
  insert: ReturnType<typeof mock>;
  select: ReturnType<typeof mock>;
  update: ReturnType<typeof mock>;
}

const session = {
  user: {
    email: "clinician@example.com",
    id: "clinician-id",
    name: "Clinician",
  },
};

function createMockContext(db: MockDb): Context {
  return {
    auth: { api: {} },
    db,
    headers: new Headers(),
    session,
    actor: actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
      userId: session.user.id,
    }),
  } as unknown as Context;
}

function createClinicalDocumentsClient(db: MockDb): ClinicalDocumentsClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db),
  }) as unknown as ClinicalDocumentsClient;
}

describe("clinicalDocumentsRouter list scope", () => {
  test("rejects unscoped PHI list without patientId or encounterId", async () => {
    const db = {
      insert: mock(),
      select: mock(),
      update: mock(),
    };
    const client = createClinicalDocumentsClient(db);

    try {
      await client.clinicalDocuments.list({ limit: 10, offset: 0 });
      throw new Error("Expected BAD_REQUEST");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"BAD_REQUEST", unknown>).code).toBe(
        "BAD_REQUEST"
      );
    }
  });
});
