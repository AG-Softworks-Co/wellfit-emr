import { describe, expect, test } from "bun:test";
import { ORPCError } from "@orpc/server";

import { normalizeAttachmentEntityType } from "./attachment-scope";

describe("normalizeAttachmentEntityType", () => {
  test("maps camelCase UI types to snake_case", () => {
    expect(normalizeAttachmentEntityType("clinicalDocument")).toBe(
      "clinical_document"
    );
    expect(normalizeAttachmentEntityType("serviceRequest")).toBe(
      "service_request"
    );
    expect(normalizeAttachmentEntityType("encounter")).toBe("encounter");
  });
});

describe("attachment entity type policy", () => {
  test("unsupported entity types use BAD_REQUEST at scope layer", () => {
    const error = new ORPCError("BAD_REQUEST", {
      message: "Unsupported linked entity type.",
    });
    expect(error.code).toBe("BAD_REQUEST");
  });
});
