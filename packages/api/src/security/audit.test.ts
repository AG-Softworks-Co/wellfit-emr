import { describe, expect, mock, test } from "bun:test";
import { ORPCError } from "@orpc/server";

import type { Context } from "../context";
import {
  recordAuditEvent,
  recordAuthorizationDenied,
  recordAuthorizationSuccess,
  resolveAuditUserId,
} from "./audit";
import { actorFromRoleMatrix, enforcePermission } from "./authorize";
import { CLINICAL_ROLES, PERMISSIONS } from "./permissions";
import { auditSuccessAfterHandler, auditSuccessAfterInput } from "./procedures";

function createAuditDb(returningRow: unknown) {
  const returning = mock(async () => [returningRow]);
  const values = mock((payload: unknown) => {
    capturedValues = payload;
    return { returning };
  });
  const insert = mock(() => ({ values }));
  let capturedValues: unknown;
  return {
    db: { insert } as unknown as Context["db"],
    getCapturedValues: () => capturedValues,
  };
}

describe("recordAuditEvent", () => {
  test("uses session userId and ignores spoofed input", async () => {
    const auditRow = {
      actionCode: PERMISSIONS.PATIENTS_READ,
      channel: "orpc",
      encounterId: null,
      entityId: "patient-1",
      entityType: "patient",
      id: 1,
      ipHash: "hash",
      occurredAt: new Date(),
      patientId: "patient-1",
      reasonCode: null,
      resultCode: "success",
      userId: "session-user",
    };
    const { db, getCapturedValues } = createAuditDb(auditRow);

    const context = {
      accessChannel: "orpc",
      actor: actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
        userId: "session-user",
      }),
      clientIp: "203.0.113.1",
      db,
      session: {
        user: {
          id: "session-user",
          email: "clinician@example.com",
          name: "Clinician",
        },
      },
    } as unknown as Context;

    const created = await recordAuditEvent(context, {
      actionCode: PERMISSIONS.PATIENTS_READ,
      entityId: "patient-1",
      entityType: "patient",
      patientId: "patient-1",
      resultCode: "success",
    });

    expect(created).toEqual(auditRow);
    expect(getCapturedValues()).toMatchObject({ userId: "session-user" });
    expect(resolveAuditUserId(context)).toBe("session-user");
  });

  test("returns null when session is missing", async () => {
    const { db } = createAuditDb(null);
    const context = {
      accessChannel: "orpc",
      db,
      session: null,
    } as unknown as Context;

    const created = await recordAuditEvent(context, {
      actionCode: PERMISSIONS.PATIENTS_READ,
      entityType: "patient",
      resultCode: "success",
    });

    expect(created).toBeNull();
  });
});

describe("recordAuthorizationDenied", () => {
  test("records denied result for PHI read permission failures", async () => {
    const auditRow = {
      actionCode: PERMISSIONS.PATIENTS_READ,
      channel: "orpc",
      encounterId: null,
      entityId: "patient-1",
      entityType: "patient",
      id: 2,
      ipHash: null,
      occurredAt: new Date(),
      patientId: "patient-1",
      reasonCode: "access_denied",
      resultCode: "denied",
      userId: "session-user",
    };
    const { db, getCapturedValues } = createAuditDb(auditRow);

    const context = {
      accessChannel: "orpc",
      db,
      session: {
        user: {
          id: "session-user",
          email: "clinician@example.com",
          name: "Clinician",
        },
      },
    } as unknown as Context;

    recordAuthorizationDenied(context, PERMISSIONS.PATIENTS_READ, {
      entityId: "patient-1",
      entityType: "patient",
      patientId: "patient-1",
      reasonCode: "access_denied",
    });

    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(getCapturedValues()).toMatchObject({
      actionCode: PERMISSIONS.PATIENTS_READ,
      resultCode: "denied",
      userId: "session-user",
      reasonCode: "access_denied",
    });
  });

  test("authorize enforcePermission emits denied audit before FORBIDDEN", async () => {
    const { db, getCapturedValues } = createAuditDb(null);
    const context = {
      accessChannel: "orpc",
      db,
      session: {
        user: {
          id: "session-user",
          email: "clinician@example.com",
          name: "Clinician",
        },
      },
    } as unknown as Context;
    const reception = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION);

    try {
      enforcePermission(context, reception, PERMISSIONS.CLINICAL_RECORDS_READ);
      throw new Error("Expected FORBIDDEN");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    }

    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(getCapturedValues()).toMatchObject({
      actionCode: PERMISSIONS.CLINICAL_RECORDS_READ,
      resultCode: "denied",
      userId: "session-user",
    });
  });

  test("FORBIDDEN is still thrown when denied audit insert fails", () => {
    const returning = mock(() =>
      Promise.reject(new Error("audit db unavailable"))
    );
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const db = { insert } as unknown as Context["db"];
    const context = {
      accessChannel: "orpc",
      db,
      session: {
        user: {
          id: "session-user",
          email: "clinician@example.com",
          name: "Clinician",
        },
      },
    } as unknown as Context;
    const reception = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION);

    try {
      enforcePermission(context, reception, PERMISSIONS.CLINICAL_RECORDS_READ);
      throw new Error("Expected FORBIDDEN");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    }
  });
});

describe("recordAuthorizationSuccess", () => {
  test("merges explicit patient and encounter scope over inferred input", async () => {
    const auditRow = {
      actionCode: PERMISSIONS.CLINICAL_DOCUMENTS_READ,
      channel: "orpc",
      encounterId: "enc-1",
      entityId: "doc-1",
      entityType: "clinical_document",
      id: 3,
      ipHash: null,
      occurredAt: new Date(),
      patientId: "patient-1",
      reasonCode: null,
      resultCode: "success",
      userId: "session-user",
    };
    const { db, getCapturedValues } = createAuditDb(auditRow);

    const context = {
      accessChannel: "orpc",
      actor: actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
        userId: "session-user",
      }),
      db,
      session: {
        user: {
          id: "session-user",
          email: "clinician@example.com",
          name: "Clinician",
        },
      },
    } as unknown as Context;

    recordAuthorizationSuccess(
      context as Parameters<typeof recordAuthorizationSuccess>[0],
      PERMISSIONS.CLINICAL_DOCUMENTS_READ,
      {
        id: "doc-1",
        entityType: "clinical_document",
        entityId: "doc-1",
        patientId: "patient-1",
        encounterId: "enc-1",
      }
    );

    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(getCapturedValues()).toMatchObject({
      actionCode: PERMISSIONS.CLINICAL_DOCUMENTS_READ,
      entityId: "doc-1",
      patientId: "patient-1",
      encounterId: "enc-1",
      resultCode: "success",
    });
  });
});

describe("audit success middleware factories", () => {
  test("exports post-handler audit middleware builders", () => {
    expect(typeof auditSuccessAfterInput(PERMISSIONS.PATIENTS_READ)).toBe(
      "function"
    );
    expect(
      typeof auditSuccessAfterHandler(PERMISSIONS.PATIENTS_READ, () => ({
        patientId: "patient-1",
      }))
    ).toBe("function");
  });
});
