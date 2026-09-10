import type { AnyRouter } from "@orpc/server";
import { z } from "zod";

import { protectedProcedure } from "../index";
import {
  listRetentionClasses,
  listRetentionEntityTypes,
} from "../services/retention";
import {
  listAdmissionOrigins,
  listDiagnosisCertainties,
  listDoseUnits,
  listPharmaceuticalForms,
  listRoutesOfAdministration,
  listServiceUnitKinds,
  type VocabularyEntry,
} from "../master-data/clinical-vocabularies";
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
import {
  listAuthRoles,
  listProfessionalTypes,
} from "../master-data/role-profile";
import { CLINICAL_ROLES } from "../security/permissions";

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
/** Lo que la pantalla necesita de una entrada: el codigo, el rotulo y el porque. */
const vocabularyEntry = z.object({
  code: z.string(),
  description: z.string().nullable(),
  displayName: z.string(),
  /** `PROVISIONAL_REVIEW` mientras nadie de fuera lo haya firmado. */
  status: z.string(),
});

function toVocabularyOption(entry: VocabularyEntry) {
  return {
    code: entry.code,
    description: entry.description ?? null,
    displayName: entry.display_name,
    status: entry.code_status,
  };
}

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
 * Los roles clinicos que la plataforma reconoce, con su nombre en castellano.
 *
 * La pantalla de roles ofrecia una lista escrita a mano —«Odontólogo»,
 * «Psicólogo», «Farmacéutico», «Técnico de laboratorio»— que no eran roles sino
 * PROFESIONES, y ninguno de esos codigos existe en `CLINICAL_ROLES`: elegir
 * cualquiera de ellos producia una fila que el servidor ya no acepta.
 *
 * La lista sale de `CLINICAL_ROLES`, que es la autoridad sobre que roles hay, y
 * el nombre visible de `auth-roles.v0.yaml`, que es donde estan traducidos. Un
 * rol nuevo aparece en la pantalla sin tocar React.
 */
const listClinicalRolesProcedure = protectedProcedure
  .output(
    z.object({
      roles: z.array(z.object({ code: z.string(), displayName: z.string() })),
    })
  )
  .handler(() => {
    const labels = new Map<string, string>();
    for (const role of listAuthRoles()) {
      if (role.platform_role_code && !labels.has(role.platform_role_code)) {
        labels.set(role.platform_role_code, role.display_name);
      }
    }
    return {
      roles: Object.values(CLINICAL_ROLES).map((code) => ({
        code,
        displayName: labels.get(code) ?? code,
      })),
    };
  });

/**
 * Las profesiones sanitarias, con el colegio que le corresponde a cada una.
 *
 * La pantalla de profesionales no tenia de donde sacarlas: la profesion no era
 * un campo, se deducia del colegio que alguien tecleara, y por eso la siembra
 * pudo dar de alta a una enfermera con colegiatura del CMP. Servirlas desde
 * aqui permite que el formulario pida la profesion —que es el dato— y deje el
 * colegio en consecuencia.
 */
const listProfessionalTypesProcedure = protectedProcedure
  .output(
    z.object({
      professionalTypes: z.array(
        z.object({
          code: z.string(),
          college: z.string().nullable(),
          displayName: z.string(),
          requiresRegistry: z.boolean(),
        })
      ),
    })
  )
  .handler(() => ({
    professionalTypes: listProfessionalTypes()
      .filter((entry) => entry.status === "active")
      .map((entry) => ({
        code: entry.professional_type_id,
        college: entry.professional_college ?? null,
        displayName: entry.display_name,
        requiresRegistry: entry.requires_professional_registry,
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

/**
 * Los vocabularios clinicos cerrados y propios, para los desplegables.
 *
 * Uno solo para los cuatro: son listas de diez o quince entradas que la
 * pantalla necesita a la vez al abrir un formulario de prescripcion o de
 * atencion. Cuatro llamadas para sesenta filas seria pagar cuatro viajes por
 * un dato que ademas no cambia mientras el servidor vive.
 */
const listClinicalVocabulariesProcedure = protectedProcedure
  .output(
    z.object({
      admissionOrigins: z.array(vocabularyEntry),
      diagnosisCertainties: z.array(
        vocabularyEntry.extend({ isDefault: z.boolean() })
      ),
      doseUnits: z.array(vocabularyEntry),
      pharmaceuticalForms: z.array(vocabularyEntry),
      routesOfAdministration: z.array(vocabularyEntry),
      serviceUnitKinds: z.array(vocabularyEntry),
    })
  )
  .handler(() => ({
    admissionOrigins: listAdmissionOrigins().map(toVocabularyOption),
    diagnosisCertainties: listDiagnosisCertainties().map((entry) => ({
      ...toVocabularyOption(entry),
      isDefault: entry.default_for_new_diagnosis,
    })),
    doseUnits: listDoseUnits().map(toVocabularyOption),
    pharmaceuticalForms: listPharmaceuticalForms().map(toVocabularyOption),
    routesOfAdministration: listRoutesOfAdministration().map(toVocabularyOption),
    serviceUnitKinds: listServiceUnitKinds().map(toVocabularyOption),
  }));

/**
 * Las clases de retencion y las entidades retenibles, desde el servidor.
 *
 * Existe porque la pantalla de retencion llevaba su propia lista y NINGUNA de
 * sus siete opciones coincidia con las ocho que acepta el router: cada creacion
 * moria en «Invalid retention class». Una de aquellas opciones era `rips`, una
 * clase que se retiro con el modulo colombiano y que la pantalla seguia
 * ofreciendo como si existiera.
 *
 * `durationYears` viaja para que la pantalla pueda explicar el plazo, pero
 * **esos plazos son los colombianos y siguen sin validarse contra normativa
 * peruana** (GAP-RET-001). Servirlos no los convierte en norma; el campo
 * `pendingLegalValidation` lo dice en el propio contrato para que ninguna
 * pantalla los presente como plazo legal peruano sin querer.
 */
const listRetentionClassesProcedure = protectedProcedure
  .output(
    z.object({
      classes: z.array(
        z.object({
          code: z.string(),
          durationYears: z.number().nullable(),
          label: z.string(),
        })
      ),
      entityTypes: z.array(z.object({ code: z.string(), label: z.string() })),
      pendingLegalValidation: z.literal(true),
    })
  )
  .handler(() => ({
    classes: listRetentionClasses(),
    entityTypes: listRetentionEntityTypes(),
    pendingLegalValidation: true as const,
  }));

export interface MasterDataRouter extends Record<string, AnyRouter> {
  checkDocumentNumber: typeof checkDocumentNumberProcedure;
  geographyCoverage: typeof geographyCoverageProcedure;
  listClinicalRoles: typeof listClinicalRolesProcedure;
  listClinicalVocabularies: typeof listClinicalVocabulariesProcedure;
  listDemographics: typeof listDemographicsProcedure;
  listDocumentTypes: typeof listDocumentTypesProcedure;
  listProfessionalRegistries: typeof listProfessionalRegistriesProcedure;
  listProfessionalTypes: typeof listProfessionalTypesProcedure;
  listRetentionClasses: typeof listRetentionClassesProcedure;
  searchUbigeo: typeof searchUbigeoProcedure;
}

export const masterDataRouter: MasterDataRouter = {
  checkDocumentNumber: checkDocumentNumberProcedure,
  geographyCoverage: geographyCoverageProcedure,
  listDemographics: listDemographicsProcedure,
  listProfessionalRegistries: listProfessionalRegistriesProcedure,
  listProfessionalTypes: listProfessionalTypesProcedure,
  listClinicalRoles: listClinicalRolesProcedure,
  listClinicalVocabularies: listClinicalVocabulariesProcedure,
  searchUbigeo: searchUbigeoProcedure,
  listDocumentTypes: listDocumentTypesProcedure,
  listRetentionClasses: listRetentionClassesProcedure,
};
