import { describe, expect, mock, test } from "bun:test";
import { createRouterClient } from "@orpc/server";

import type { Context } from "../context";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES } from "../security/permissions";
import { appRouter } from "./index";

interface AttachmentsClient {
  attachments: {
    createBinaryObject(input: unknown): Promise<unknown>;
    createLink(input: unknown): Promise<unknown>;
    listLinks(input: unknown): Promise<unknown>;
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

const binaryObjectRecord = {
  createdAt: new Date("2026-04-23T00:00:00.000Z"),
  encryptedKeyRef: "key-ref-1",
  hashSha256: "abc123",
  id: "binary-id",
  mimeType: "application/pdf",
  retentionClass: "clinical",
  sizeBytes: 1024,
  storageLocator: "s3://bucket/file.pdf",
};

const attachmentLinkRecord = {
  binaryId: "binary-id",
  capturedAt: new Date("2026-04-23T00:00:00.000Z"),
  classification: "support",
  id: "link-id",
  linkedEntityId: "encounter-id",
  linkedEntityType: "encounter",
  title: "Lab results",
};

function createEncounterLookupSelect() {
  const limit = mock(async () => [
    { patientId: "patient-id", siteId: "site-id" },
  ]);
  const where = mock(() => ({ limit }));
  const from = mock(() => ({ where }));
  return { from };
}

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

function createAttachmentsClient(db: MockDb): AttachmentsClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db),
  }) as unknown as AttachmentsClient;
}

describe("attachmentsRouter", () => {
  test("creates a binary object", async () => {
    const returning = mock(async () => [binaryObjectRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const db = {
      insert,
      select: mock(),
      update: mock(),
    };
    const client = createAttachmentsClient(db);

    const result = await client.attachments.createBinaryObject({
      encryptedKeyRef: "key-ref-1",
      hashSha256: "abc123",
      mimeType: "application/pdf",
      retentionClass: "clinical",
      sizeBytes: 1024,
      storageLocator: "s3://bucket/file.pdf",
    });

    expect(result).toEqual(binaryObjectRecord);
    expect(insert).toHaveBeenCalled();
  });

  test("creates an attachment link scoped to encounter", async () => {
    const returning = mock(async () => [attachmentLinkRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const db = {
      insert,
      select: mock(() => createEncounterLookupSelect()),
      update: mock(),
    };
    const client = createAttachmentsClient(db);

    const result = await client.attachments.createLink({
      binaryId: "binary-id",
      capturedAt: "2026-04-23T00:00:00.000Z",
      classification: "support",
      linkedEntityId: "encounter-id",
      linkedEntityType: "encounter",
      title: "Lab results",
    });

    expect(result).toEqual(attachmentLinkRecord);
  });

  test("lists attachment links with pagination after encounter scope check", async () => {
    const offset = mock(async () => [attachmentLinkRecord]);
    const limit = mock(() => ({ offset }));
    const orderBy = mock(() => ({ limit }));
    const where = mock(() => ({ orderBy }));
    const from = mock(() => ({ where }));

    const totalWhere = mock(async () => [{ value: 1 }]);
    const totalFrom = mock(() => ({ where: totalWhere }));

    const select = mock((projection?: unknown) => {
      if (projection) {
        return { from: totalFrom };
      }
      return { from };
    });

    let callCount = 0;
    const scopedSelect = mock((projection?: unknown) => {
      callCount += 1;
      if (callCount === 1) {
        return createEncounterLookupSelect();
      }
      return select(projection);
    });

    const auditReturning = mock(async () => [
      {
        actionCode: "attachments.read",
        channel: "orpc",
        encounterId: "encounter-id",
        entityId: "encounter-id",
        entityType: "attachment_link",
        id: 1,
        ipHash: null,
        occurredAt: new Date(),
        patientId: null,
        reasonCode: null,
        resultCode: "success",
        userId: session.user.id,
      },
    ]);
    const auditValues = mock(() => ({ returning: auditReturning }));
    const insert = mock(() => ({ values: auditValues }));

    const db = {
      insert,
      select: scopedSelect,
      update: mock(),
    };
    const client = createAttachmentsClient(db);

    const result = await client.attachments.listLinks({
      limit: 10,
      linkedEntityId: "encounter-id",
      linkedEntityType: "encounter",
      offset: 0,
    });

    expect(result).toEqual({
      items: [attachmentLinkRecord],
      limit: 10,
      offset: 0,
      total: 1,
    });

    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(insert).toHaveBeenCalled();
    expect(auditValues).toHaveBeenCalledWith(
      expect.objectContaining({
        actionCode: "attachments.read",
        encounterId: "encounter-id",
        resultCode: "success",
        userId: session.user.id,
      })
    );
  });
});
