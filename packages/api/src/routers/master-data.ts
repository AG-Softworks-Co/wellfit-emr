import type { AnyRouter } from "@orpc/server";
import { z } from "zod";

import { protectedProcedure } from "../index";
import {
  listFinancingSchemes,
  listProfessionalRegistries,
  listResidenceZones,
  listSexes,
  searchUbigeo,
  ubigeoIngestionStatus,
} from "../master-data/demographics";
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

const codedEntrySchema = z.object({
  code: z.string(),
  displayName: z.string(),
});

/**
 * Demografia canonica peruana. Reemplaza las consultas del formulario de
 * admision a `Sexo` y `ZonaVersion2` de SISPRO Colombia.
 */
const listDemographicsProcedure = protectedProcedure
  .output(
    z.object({
      financingSchemes: z.array(
        codedEntrySchema.extend({
          defaultForNewPatient: z.boolean(),
          kind: z.string(),
          shortName: z.string(),
        })
      ),
      residenceZones: z.array(codedEntrySchema),
      sexes: z.array(codedEntrySchema),
    })
  )
  .handler(() => ({
    financingSchemes: listFinancingSchemes().map((scheme) => ({
      code: scheme.code,
      defaultForNewPatient: scheme.default_for_new_patient,
      displayName: scheme.display_name,
      kind: scheme.kind,
      shortName: scheme.short_name,
    })),
    residenceZones: listResidenceZones().map((zone) => ({
      code: zone.code,
      displayName: zone.display_name,
    })),
    sexes: listSexes().map((sex) => ({
      code: sex.code,
      displayName: sex.display_name,
    })),
  }));

/**
 * Cobertura real del catalogo UBIGEO. La UI lo usa para decir por que el
 * selector de distrito esta vacio en vez de parecer roto.
 */
const geographyCoverageProcedure = protectedProcedure
  .output(
    z.object({
      departments: z.number(),
      districts: z.number(),
      provinces: z.number(),
      resolvableLevel: z.enum(["department", "province", "district"]),
    })
  )
  .handler(() => ubigeoIngestionStatus());

/**
 * Colegios profesionales que habilitan el ejercicio. Reemplaza al campo unico
 * RETHUS: en Peru el emisor es parte del dato, porque cada profesion colegia
 * por separado.
 */
const listProfessionalRegistriesProcedure = protectedProcedure
  .output(
    z.object({
      registries: z.array(
        z.object({
          code: z.string(),
          displayName: z.string(),
          numberLabel: z.string(),
          profession: z.string(),
          shortName: z.string(),
        })
      ),
    })
  )
  .handler(() => ({
    registries: listProfessionalRegistries().map((registry) => ({
      code: registry.code,
      displayName: registry.display_name,
      numberLabel: registry.number_label,
      profession: registry.profession,
      shortName: registry.short_name,
    })),
  }));

/**
 * Buscador de ubicaciones UBIGEO. Reemplaza las consultas a la tabla
 * `Municipio` de SISPRO en el selector geografico.
 */
const searchUbigeoProcedure = protectedProcedure
  .input(
    z.object({
      limit: z.number().int().min(1).max(50).default(20),
      search: z.string().default(""),
    })
  )
  .output(
    z.object({
      entries: z.array(
        z.object({
          code: z.string(),
          level: z.enum(["department", "province", "district"]),
          name: z.string(),
          path: z.string(),
        })
      ),
    })
  )
  .handler(({ input }) => ({
    entries: searchUbigeo(input.search, input.limit),
  }));

export interface MasterDataRouter extends Record<string, AnyRouter> {
  checkDocumentNumber: typeof checkDocumentNumberProcedure;
  geographyCoverage: typeof geographyCoverageProcedure;
  listDemographics: typeof listDemographicsProcedure;
  listDocumentTypes: typeof listDocumentTypesProcedure;
  listProfessionalRegistries: typeof listProfessionalRegistriesProcedure;
  searchUbigeo: typeof searchUbigeoProcedure;
}

export const masterDataRouter: MasterDataRouter = {
  checkDocumentNumber: checkDocumentNumberProcedure,
  geographyCoverage: geographyCoverageProcedure,
  listDemographics: listDemographicsProcedure,
  listProfessionalRegistries: listProfessionalRegistriesProcedure,
  searchUbigeo: searchUbigeoProcedure,
  listDocumentTypes: listDocumentTypesProcedure,
};
