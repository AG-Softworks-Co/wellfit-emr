import { describe, expect, test } from "bun:test";

import {
  canPhysicallyDelete,
  canTransition,
  DOCUMENT_STATUS,
  isCorrectable,
  isEditable,
  isSignable,
  isVoidable,
  requireCorrectable,
  requireEditable,
  requireSignable,
  requireTransition,
  requireVoidable,
  verifyClinicalDocumentSignature,
} from "./clinical-document-policy";

describe("clinical-document-policy", () => {
  describe("canTransition", () => {
    test("draft -> signed", () => {
      expect(canTransition(DOCUMENT_STATUS.DRAFT, DOCUMENT_STATUS.SIGNED)).toBe(
        true
      );
    });
    test("draft -> voided", () => {
      expect(canTransition(DOCUMENT_STATUS.DRAFT, DOCUMENT_STATUS.VOIDED)).toBe(
        true
      );
    });
    test("signed -> corrected", () => {
      expect(
        canTransition(DOCUMENT_STATUS.SIGNED, DOCUMENT_STATUS.CORRECTED)
      ).toBe(true);
    });
    test("signed -> voided", () => {
      expect(
        canTransition(DOCUMENT_STATUS.SIGNED, DOCUMENT_STATUS.VOIDED)
      ).toBe(true);
    });
    test("signed -> archived", () => {
      expect(
        canTransition(DOCUMENT_STATUS.SIGNED, DOCUMENT_STATUS.ARCHIVED)
      ).toBe(true);
    });
    test("corrected -> corrected", () => {
      expect(
        canTransition(DOCUMENT_STATUS.CORRECTED, DOCUMENT_STATUS.CORRECTED)
      ).toBe(true);
    });
    test("corrected -> voided", () => {
      expect(
        canTransition(DOCUMENT_STATUS.CORRECTED, DOCUMENT_STATUS.VOIDED)
      ).toBe(true);
    });
    test("corrected -> archived", () => {
      expect(
        canTransition(DOCUMENT_STATUS.CORRECTED, DOCUMENT_STATUS.ARCHIVED)
      ).toBe(true);
    });
    test("voided -> archived", () => {
      expect(
        canTransition(DOCUMENT_STATUS.VOIDED, DOCUMENT_STATUS.ARCHIVED)
      ).toBe(true);
    });
    test("archived -> anything is blocked", () => {
      expect(
        canTransition(DOCUMENT_STATUS.ARCHIVED, DOCUMENT_STATUS.DRAFT)
      ).toBe(false);
      expect(
        canTransition(DOCUMENT_STATUS.ARCHIVED, DOCUMENT_STATUS.SIGNED)
      ).toBe(false);
    });
    test("signed -> draft is blocked", () => {
      expect(canTransition(DOCUMENT_STATUS.SIGNED, DOCUMENT_STATUS.DRAFT)).toBe(
        false
      );
    });
  });

  describe("isEditable", () => {
    test("only draft is editable", () => {
      expect(isEditable(DOCUMENT_STATUS.DRAFT)).toBe(true);
      expect(isEditable(DOCUMENT_STATUS.SIGNED)).toBe(false);
      expect(isEditable(DOCUMENT_STATUS.CORRECTED)).toBe(false);
      expect(isEditable(DOCUMENT_STATUS.VOIDED)).toBe(false);
      expect(isEditable(DOCUMENT_STATUS.ARCHIVED)).toBe(false);
    });
  });

  describe("isSignable", () => {
    test("only draft is signable", () => {
      expect(isSignable(DOCUMENT_STATUS.DRAFT)).toBe(true);
      expect(isSignable(DOCUMENT_STATUS.SIGNED)).toBe(false);
    });
  });

  describe("isCorrectable", () => {
    test("signed and corrected are correctable", () => {
      expect(isCorrectable(DOCUMENT_STATUS.SIGNED)).toBe(true);
      expect(isCorrectable(DOCUMENT_STATUS.CORRECTED)).toBe(true);
      expect(isCorrectable(DOCUMENT_STATUS.DRAFT)).toBe(false);
    });
  });

  describe("isVoidable", () => {
    test("draft, signed, corrected are voidable", () => {
      expect(isVoidable(DOCUMENT_STATUS.DRAFT)).toBe(true);
      expect(isVoidable(DOCUMENT_STATUS.SIGNED)).toBe(true);
      expect(isVoidable(DOCUMENT_STATUS.CORRECTED)).toBe(true);
      expect(isVoidable(DOCUMENT_STATUS.VOIDED)).toBe(false);
      expect(isVoidable(DOCUMENT_STATUS.ARCHIVED)).toBe(false);
    });
  });

  describe("canPhysicallyDelete", () => {
    test("only draft can be physically deleted", () => {
      expect(canPhysicallyDelete(DOCUMENT_STATUS.DRAFT)).toBe(true);
      expect(canPhysicallyDelete(DOCUMENT_STATUS.SIGNED)).toBe(false);
      expect(canPhysicallyDelete(DOCUMENT_STATUS.CORRECTED)).toBe(false);
      expect(canPhysicallyDelete(DOCUMENT_STATUS.VOIDED)).toBe(false);
      expect(canPhysicallyDelete(DOCUMENT_STATUS.ARCHIVED)).toBe(false);
    });
  });

  describe("require helpers throw on invalid state", () => {
    test("requireSignable throws for signed", () => {
      expect(() => requireSignable(DOCUMENT_STATUS.SIGNED)).toThrow();
    });
    test("requireCorrectable throws for draft", () => {
      expect(() => requireCorrectable(DOCUMENT_STATUS.DRAFT)).toThrow();
    });
    test("requireEditable throws for signed", () => {
      expect(() => requireEditable(DOCUMENT_STATUS.SIGNED)).toThrow();
    });
    test("requireVoidable throws for voided", () => {
      expect(() => requireVoidable(DOCUMENT_STATUS.VOIDED)).toThrow();
    });
    test("requireTransition throws for invalid transition", () => {
      expect(() =>
        requireTransition(DOCUMENT_STATUS.SIGNED, DOCUMENT_STATUS.DRAFT)
      ).toThrow();
    });
  });

  describe("verifyClinicalDocumentSignature", () => {
    test("returns false when signatureHashSha256 is null", async () => {
      const result = await verifyClinicalDocumentSignature({
        hashSha256: "abc",
        signatureHashSha256: null,
        signatureMetadataJson: null,
      });
      expect(result).toBe(false);
    });

    test("returns true for a valid recomputed hash", async () => {
      const metadata = {
        documentId: "doc-1",
        hashSha256: "abc",
        signedAt: "2026-06-05T12:00:00.000Z",
        signedByUserId: "user-1",
        versionId: "ver-1",
        versionNo: 1,
      };
      const payload = JSON.stringify(metadata);
      const encoder = new TextEncoder();
      const data = encoder.encode(payload);
      const hashBuffer = await crypto.subtle.digest("SHA-256", data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const signatureHash = hashArray
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");

      const result = await verifyClinicalDocumentSignature({
        hashSha256: "abc",
        signatureHashSha256: signatureHash,
        signatureMetadataJson: metadata,
      });
      expect(result).toBe(true);
    });

    test("returns false for tampered metadata", async () => {
      const metadata = {
        documentId: "doc-1",
        hashSha256: "abc",
        signedAt: "2026-06-05T12:00:00.000Z",
        signedByUserId: "user-1",
        versionId: "ver-1",
        versionNo: 1,
      };
      const payload = JSON.stringify(metadata);
      const encoder = new TextEncoder();
      const data = encoder.encode(payload);
      const hashBuffer = await crypto.subtle.digest("SHA-256", data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const signatureHash = hashArray
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");

      const result = await verifyClinicalDocumentSignature({
        hashSha256: "abc",
        signatureHashSha256: signatureHash,
        signatureMetadataJson: { ...metadata, versionNo: 2 },
      });
      expect(result).toBe(false);
    });
  });
});
