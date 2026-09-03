import type { AnyRouter } from "@orpc/server";
import { z } from "zod";

import { protectedProcedure } from "../index";
import {
  listDocumentTypesFor,
  validateDocumentNumber,
} from "../master-data/document-types";

const documentTypeSchema = z.object({
  code: z.string(),
  defaultForNewPatient: z.boolean(),
  displayName: z.string(),
  issuer: z.string().nullable(),
  lengthMax: z.number().nullable(),
  lengthMin: z.number().nullable(),
  nationalityScope: z.string(),
  numericOnly: z.boolean(),
  shortName: z.string(),
});

/**
 * Catalogo de tipos de documento. Es dato maestro publico del producto, no PHI:
 * cualquier sesion valida puede leerlo para pintar un desplegable, igual que el
 * formulario de admision necesita antes de que exista un paciente.
 */
const listDocumentTypesProcedure = protectedProcedure
  .input(
    z.object({
      subject: z.enum(["patient", "practitioner"]).default("patient"),
    })
  )
  .output(z.object({ documentTypes: z.array(documentTypeSchema) }))
  .handler(({ input }) => ({
    documentTypes: listDocumentTypesFor(input.subject).map((type) => ({
      code: type.code,
      defaultForNewPatient: type.default_for_new_patient,
      displayName: type.display_name,
      issuer: type.issuer ?? null,
      lengthMax: type.length_max ?? null,
      lengthMin: type.length_min ?? null,
      nationalityScope: type.nationality_scope,
      numericOnly: type.numeric_only,
      shortName: type.short_name,
    })),
  }));

/**
 * Comprueba un numero contra las reglas declaradas del tipo. La UI lo usa para
 * avisar antes de enviar; el servidor vuelve a validar al escribir, porque una
 * comprobacion de interfaz nunca es la garantia.
 */
const checkDocumentNumberProcedure = protectedProcedure
  .input(
    z.object({
      documentNumber: z.string(),
      documentType: z.string().min(1),
    })
  )
  .output(
    z.object({
      issue: z.object({ code: z.string(), message: z.string() }).nullable(),
      valid: z.boolean(),
    })
  )
  .handler(({ input }) => {
    const issue = validateDocumentNumber(
      input.documentType,
      input.documentNumber
    );
    return { issue, valid: issue === null };
  });

export interface MasterDataRouter extends Record<string, AnyRouter> {
  checkDocumentNumber: typeof checkDocumentNumberProcedure;
  listDocumentTypes: typeof listDocumentTypesProcedure;
}

export const masterDataRouter: MasterDataRouter = {
  checkDocumentNumber: checkDocumentNumberProcedure,
  listDocumentTypes: listDocumentTypesProcedure,
};
