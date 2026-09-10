import { fireworks } from "@ai-sdk/fireworks";
import {
  allergyIntolerance,
  attachmentLink,
  binaryObject,
  clinicalDocument,
  clinicalDocumentVersion,
  consentRecord,
  dataDisclosureAuthorization,
  diagnosis,
  diagnosticReport,
  documentSection,
  encounter,
  incapacityCertificate,
  interconsultation,
  type JsonRecord,
  medicationOrder,
  observation,
  patient,
  patientDocument,
  practitioner,
  procedureRecord,
  serviceRequest,
} from "@ibt-his-platform/db/schema/clinical";
import {
  peruReferenceCatalog,
  peruReferenceEntry,
} from "@ibt-his-platform/db/schema/peru-reference";
import { stepCountIs, ToolLoopAgent, type ToolSet, tool } from "ai";
import { and, asc, desc, eq, like, or } from "drizzle-orm";
import { z } from "zod";
import {
  allergenName,
  checkAllergies,
  describeConflicts,
} from "../clinical/allergy-check";
import {
  checkInteractions,
  describeInteractionCheck,
  describeInteractions,
  requiresJustification,
} from "../clinical/interaction-check";
import {
  checkMaxDose,
  describeExcess,
  describeMaxDoseCheck,
  requiresJustification as maxDoseRequiresJustification,
} from "../clinical/max-dose-check";
import type { Context, Db } from "../context";
import { isKnownDiagnosisCertainty } from "../master-data/clinical-vocabularies";
import {
  type AuditResultCode,
  recordAuditEvent as persistAuditEvent,
  recordAuditEventSafe,
} from "../security/audit";
import { requirePatientListScope } from "../security/authorize";
import { patientInListScopeCondition } from "../security/patient-horizontal-scope";
import { PERMISSIONS } from "../security/permissions";
import {
  PERU_CATALOG_CODES,
  validatePeruCode,
} from "../services/peru-catalog-validation";
import {
  assertChatToolAuthorized,
  CHAT_ACCESS_DENIED_MESSAGE,
  formatAuthFailure,
} from "./chat-tool-auth";

/**
 * Las tres barreras clínicas, corridas por la vía del asistente.
 *
 * Existen aquí y no solo en el router porque el asistente escribe por su cuenta:
 * sin esto, las barreras estarían en la pantalla y no en la mitad del sistema
 * que prescribe sola. Y aquí **no hay excepción posible** —ninguna de las tres
 * admite justificación por esta vía—: la justificación la firma quien prescribe,
 * y el asistente no puede firmarla en su nombre. Solo puede negarse.
 *
 * Devuelve los tres resultados aunque una frene, porque los que no frenaron
 * siguen teniendo que quedar escritos en la orden.
 */
async function runPrescriptionBarriers(params: {
  allergies: Parameters<typeof checkAllergies>[0]["allergies"];
  atcCode: string | null | undefined;
  db: Db;
  dose: Parameters<typeof checkMaxDose>[0]["dose"];
  patientId: string;
}) {
  const allergyCheck = checkAllergies({
    allergies: params.allergies,
    atcCode: params.atcCode,
  });

  const activeMedications = await params.db
    .select({
      amount: medicationOrder.doseAmount,
      atcCode: medicationOrder.atcCode,
      genericName: medicationOrder.genericName,
      id: medicationOrder.id,
      perDay: medicationOrder.dosesPerDay,
      unit: medicationOrder.doseAmountUnit,
    })
    .from(medicationOrder)
    .where(
      and(
        eq(medicationOrder.patientId, params.patientId),
        eq(medicationOrder.status, "active")
      )
    );

  const interactionCheck = checkInteractions({
    activeMedications,
    atcCode: params.atcCode,
  });

  const [patientRow] = await params.db
    .select({ birthDate: patient.birthDate })
    .from(patient)
    .where(eq(patient.id, params.patientId))
    .limit(1);

  const maxDoseCheck = checkMaxDose({
    activeMedications,
    atcCode: params.atcCode,
    dose: params.dose,
    patientAgeYears: agentAgeInYears(patientRow?.birthDate ?? null),
  });

  const blocked = [
    {
      actionCode: "ai.medication_order.allergy_conflict.denied",
      blocks: allergyCheck.status === "conflict",
      detail: describeConflicts(allergyCheck.conflicts),
      summary: "pertenece a un grupo al que el paciente tiene alergia activa",
    },
    {
      actionCode: "ai.medication_order.interaction_conflict.denied",
      blocks: requiresJustification(interactionCheck),
      detail: describeInteractions(interactionCheck.findings),
      summary: "interacciona con la medicación activa del paciente",
    },
    {
      actionCode: "ai.medication_order.max_dose_exceeded.denied",
      blocks: maxDoseRequiresJustification(maxDoseCheck),
      detail: describeExcess(maxDoseCheck),
      summary: "supera la dosis diaria máxima",
    },
  ].find((barrier) => barrier.blocks);

  return { allergyCheck, blocked, interactionCheck, maxDoseCheck };
}

/** Años cumplidos, o `null` si no consta la fecha de nacimiento. */
function agentAgeInYears(birthDate: Date | null): number | null {
  if (!birthDate) {
    return null;
  }
  const now = new Date();
  let age = now.getFullYear() - birthDate.getFullYear();
  const monthDiff = now.getMonth() - birthDate.getMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && now.getDate() < birthDate.getDate())
  ) {
    age -= 1;
  }
  return age < 0 ? null : age;
}

export const SYSTEM_PROMPT = `Eres un asistente médico de IBT HIS Platform, un sistema de Historia Clínica Electrónica conforme a la normativa colombiana (Ley 23 de 1981, Resolución 1995 de 1999, Ley 2015 de 2020, Resolución 866 de 2021, Resolución 1888 de 2025, Ley 1581 de 2012).

Tu rol es asistir a médicos y profesionales de salud en:
- Consultar información clínica de pacientes
- Revisar historias clínicas, diagnósticos, alergias y medicamentos
- Crear prescripciones médicas (órdenes de medicación)
- Registrar diagnósticos, signos vitales/observaciones, procedimientos, órdenes de servicio, interconsultas e incapacidades cuando el usuario lo solicite explícitamente
- Preparar borradores de documentos clínicos para revisión y firma manual
- Generar resúmenes clínicos
- Consultar los padrones oficiales peruanos (CIE-10 y CPMS del MINSA, UBIGEO del INEI)
- Responder preguntas sobre normatividad colombiana en salud

REGLAS IMPORTANTES:
1. Siempre verifica la identidad del paciente antes de dar información clínica
2. Nunca inventes datos clínicos que no existan en el sistema
3. Para prescripciones, primero revisa alergias, medicamentos activos, atención activa y profesional prescriptor; luego usa create_medication_order solo si el usuario pidió crear la prescripción de forma explícita. Incluye siempre doseAmount, doseAmountUnit y dosesPerDay cuando el medicamento se mida así: sin ellos la dosis máxima no se puede comprobar, y una prescripción sin comprobar no es una prescripción segura.
4. Para cualquier escritura clínica (diagnósticos, observaciones, procedimientos, órdenes, interconsultas, incapacidades o documentos), confirma que el usuario pidió registrar/crear explícitamente y valida paciente, atención y profesional cuando aplique.
5. Nunca firmes documentos clínicos desde el chat; solo puedes crear borradores para revisión y firma manual.
6. Indica claramente cuando algo es una sugerencia vs un dato del sistema.
7. Usa la terminología peruana: CIE-10 del MINSA para diagnósticos y CPMS (RM 550-2023) para procedimientos. CUPS es colombiano y no rige aquí.
8. Responde en español por defecto.
9. Si no tienes un paciente seleccionado, pide al usuario que seleccione uno primero.
10. No entregues diagnósticos definitivos ni sustituyas el criterio clínico del médico; prioriza resúmenes, verificación de datos, alertas de seguridad y borradores accionables.
11. HERRAMIENTAS DE SELECCIÓN INTERACTIVA: Cuando necesites una fecha, un profesional o una atención, USA DIRECTAMENTE pick_date, pick_practitioner o pick_encounter SIN preguntar primero al usuario si quiere usar el selector. Invoca la herramienta de inmediato; el usuario verá la interfaz y seleccionará. No digas "¿quieres que muestre el selector?" ni "¿deseas que use la interfaz?"; simplemente úsala.`;

interface MedicalToolOptions {
  /** Request context with session + actor for RBAC (`authorize.ts`). */
  securityContext?: Context;
  selectedPatientId?: string | null;
  userId?: string | null;
}

interface MedicalAgentOptions extends MedicalToolOptions {
  instructions?: string;
}

function formatToolError(error: unknown, secureChat = false) {
  if (secureChat) {
    return formatAuthFailure(error);
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Error inesperado al ejecutar la herramienta.";
}

function logToolFailure(toolName: string, error: unknown) {
  console.error(`[ai-chat] tool ${toolName} failed`, error);
}

function withToolObservability<TTools extends ToolSet>(
  tools: TTools,
  authOptions?: Pick<
    MedicalToolOptions,
    "securityContext" | "selectedPatientId"
  >
): TTools {
  const instrumented = {} as TTools;

  for (const [toolName, toolDefinition] of Object.entries(tools) as [
    keyof TTools & string,
    TTools[keyof TTools & string],
  ][]) {
    const execute = toolDefinition.execute;

    if (!execute) {
      instrumented[toolName] = toolDefinition;
      continue;
    }

    instrumented[toolName] = {
      ...toolDefinition,
      execute: async (input, options) => {
        const startedAt = performance.now();
        console.info(`[ai-chat] tool ${toolName} started`);

        if (authOptions?.securityContext) {
          const auth = await assertChatToolAuthorized(
            authOptions.securityContext,
            toolName,
            input,
            authOptions.selectedPatientId
          );
          if (!auth.ok) {
            console.info(`[ai-chat] tool ${toolName} denied`, {
              durationMs: Math.round(performance.now() - startedAt),
            });
            return {
              error: auth.error,
              success: false,
            };
          }
        }

        try {
          const output = await execute(input, options);
          console.info(`[ai-chat] tool ${toolName} completed`, {
            durationMs: Math.round(performance.now() - startedAt),
          });
          return output;
        } catch (error) {
          logToolFailure(toolName, error);
          return {
            error: formatToolError(
              error,
              Boolean(authOptions?.securityContext)
            ),
            success: false,
          };
        }
      },
    };
  }

  return instrumented;
}

export function createMedicalTools(db: Db, options: MedicalToolOptions = {}) {
  const assertSelectedPatient = (patientId: string) => {
    if (options.selectedPatientId && patientId !== options.selectedPatientId) {
      return {
        ok: false as const,
        error:
          "La herramienta solo puede operar sobre el paciente seleccionado en la conversación.",
      };
    }

    return { ok: true as const };
  };

  const assertEncounterForSelectedPatient = async (encounterId: string) => {
    if (!options.selectedPatientId) {
      return { ok: true as const };
    }

    const [foundEncounter] = await db
      .select({ patientId: encounter.patientId })
      .from(encounter)
      .where(eq(encounter.id, encounterId))
      .limit(1);

    if (foundEncounter?.patientId === options.selectedPatientId) {
      return { ok: true as const };
    }

    return {
      ok: false as const,
      error:
        "La atención solicitada no pertenece al paciente seleccionado en la conversación.",
    };
  };

  const assertActivePractitioner = async (practitionerId: string) => {
    const [foundPractitioner] = await db
      .select({ active: practitioner.active, id: practitioner.id })
      .from(practitioner)
      .where(eq(practitioner.id, practitionerId))
      .limit(1);

    if (foundPractitioner?.active) {
      return { ok: true as const };
    }

    return {
      ok: false as const,
      error: "El profesional no existe o no está activo.",
    };
  };

  const assertPatientEncounter = async (
    patientId: string,
    encounterId: string
  ) => {
    const selectedPatientCheck = assertSelectedPatient(patientId);
    if (!selectedPatientCheck.ok) {
      return selectedPatientCheck;
    }

    const [foundEncounter] = await db
      .select({ patientId: encounter.patientId })
      .from(encounter)
      .where(eq(encounter.id, encounterId))
      .limit(1);

    if (foundEncounter?.patientId === patientId) {
      return { ok: true as const };
    }

    return {
      ok: false as const,
      error:
        "La atención indicada no existe o no pertenece al paciente seleccionado.",
    };
  };

  const formatDate = (value: Date | null) =>
    value ? value.toLocaleDateString("es-PE") : null;

  const parseToolDate = (value: string) => {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error(
        `Fecha inválida: '${value}'. Usa formato ISO o YYYY-MM-DD.`
      );
    }

    return parsed;
  };

  const parseOptionalToolDate = (value: string | null) =>
    value ? parseToolDate(value) : null;

  const normalizeText = (value: string) =>
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

  type AllergyRecord = typeof allergyIntolerance.$inferSelect;
  type MedicationOrderRecord = typeof medicationOrder.$inferSelect;

  const collectMedicationSafetyWarnings = (input: {
    activeMedications: MedicationOrderRecord[];
    allergies: AllergyRecord[];
    proposedMedicationGenericName: string | null;
  }) => {
    const warnings: string[] = [];

    if (input.allergies.length > 0) {
      warnings.push("El paciente tiene alergias activas registradas.");
    }

    if (!input.proposedMedicationGenericName) {
      return warnings;
    }

    const normalizedMedication = normalizeText(
      input.proposedMedicationGenericName
    );
    const duplicateMedication = input.activeMedications.find((item) =>
      normalizeText(item.genericName).includes(normalizedMedication)
    );
    if (duplicateMedication) {
      warnings.push(
        `Posible duplicidad con medicamento activo: ${duplicateMedication.genericName}.`
      );
    }

    const possibleAllergy = input.allergies.find((item) => {
      const substance = normalizeText(item.substanceCode);
      return (
        substance.includes(normalizedMedication) ||
        normalizedMedication.includes(substance)
      );
    });
    if (possibleAllergy) {
      warnings.push(
        `Posible relación con alergia activa: ${possibleAllergy.substanceCode}.`
      );
    }

    return warnings;
  };

  const collectCareContextWarnings = async (input: {
    activeEncounterFound: boolean;
    encounterId: string | null;
    patientId: string;
    prescriberId: string | null;
  }) => {
    const warnings: string[] = [];

    if (input.encounterId) {
      const encounterCheck = await assertPatientEncounter(
        input.patientId,
        input.encounterId
      );
      if (!encounterCheck.ok) {
        warnings.push(encounterCheck.error);
      }
    } else if (!input.activeEncounterFound) {
      warnings.push("No hay atención activa para este paciente.");
    }

    if (input.prescriberId) {
      const practitionerCheck = await assertActivePractitioner(
        input.prescriberId
      );
      if (!practitionerCheck.ok) {
        warnings.push(practitionerCheck.error);
      }
    }

    return warnings;
  };

  const assertAttachmentScope = async (
    linkedEntityType: string,
    linkedEntityId: string
  ) => {
    if (!options.selectedPatientId) {
      return { ok: true as const };
    }

    if (linkedEntityType === "patient") {
      return assertSelectedPatient(linkedEntityId);
    }

    if (linkedEntityType === "encounter") {
      return assertEncounterForSelectedPatient(linkedEntityId);
    }

    if (linkedEntityType === "clinical_document") {
      const [doc] = await db
        .select({ patientId: clinicalDocument.patientId })
        .from(clinicalDocument)
        .where(eq(clinicalDocument.id, linkedEntityId))
        .limit(1);

      return doc?.patientId === options.selectedPatientId
        ? { ok: true as const }
        : {
            ok: false as const,
            error:
              "El documento solicitado no pertenece al paciente seleccionado.",
          };
    }

    if (linkedEntityType === "service_request") {
      const [request] = await db
        .select({ patientId: serviceRequest.patientId })
        .from(serviceRequest)
        .where(eq(serviceRequest.id, linkedEntityId))
        .limit(1);

      return request?.patientId === options.selectedPatientId
        ? { ok: true as const }
        : {
            ok: false as const,
            error: "La orden solicitada no pertenece al paciente seleccionado.",
          };
    }

    return {
      ok: false as const,
      error:
        "No se puede verificar el alcance del anexo para el paciente seleccionado.",
    };
  };

  const denyPatientDocumentScope = (
    reason: "document_not_found" | "document_patient_mismatch",
    documentId: string,
    toolName: string
  ) => {
    console.info(`[ai-chat] patient document scope denied: ${reason}`, {
      documentId,
      selectedPatientId: options.selectedPatientId,
    });
    const securityContext = options.securityContext;
    if (securityContext?.session) {
      recordAuditEventSafe(securityContext, {
        actionCode: PERMISSIONS.CLINICAL_DOCUMENTS_READ,
        entityType: "ai_chat_tool",
        entityId: toolName,
        patientId: options.selectedPatientId ?? null,
        encounterId: null,
        resultCode: "denied",
        reasonCode: reason,
      });
    }
    return {
      ok: false as const,
      error: CHAT_ACCESS_DENIED_MESSAGE,
    };
  };

  const assertPatientDocumentScope = async (
    documentId: string,
    toolName: string
  ) => {
    if (!options.selectedPatientId) {
      return {
        ok: false as const,
        error: "Selecciona un paciente antes de consultar documentos adjuntos.",
      };
    }

    const [doc] = await db
      .select({ patientId: patientDocument.patientId })
      .from(patientDocument)
      .where(eq(patientDocument.id, documentId))
      .limit(1);

    if (!doc) {
      return denyPatientDocumentScope(
        "document_not_found",
        documentId,
        toolName
      );
    }

    if (doc.patientId === options.selectedPatientId) {
      return { ok: true as const };
    }

    return denyPatientDocumentScope(
      "document_patient_mismatch",
      documentId,
      toolName
    );
  };

  const computeSha256 = async (input: string) => {
    const encoder = new TextEncoder();
    const data = encoder.encode(input);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  };

  const recordAuditEvent = async (input: {
    actionCode: string;
    patientId?: string | null;
    encounterId?: string | null;
    entityType: string;
    entityId?: string | null;
    reasonCode?: string | null;
    resultCode: AuditResultCode;
  }) => {
    if (!options.userId) {
      return;
    }

    const context = {
      accessChannel: "ai-chat",
      db,
      session: {
        user: {
          id: options.userId,
        },
      },
    } as unknown as Context;

    await persistAuditEvent(context, {
      actionCode: input.actionCode,
      encounterId: input.encounterId ?? null,
      entityId: input.entityId ?? null,
      entityType: input.entityType,
      patientId: input.patientId ?? null,
      reasonCode: input.reasonCode ?? null,
      resultCode: input.resultCode,
    }).catch((error) => {
      console.error("[ai-chat] failed to record audit event", error);
    });
  };

  const tools = {
    search_peru_catalog: tool({
      description:
        "Buscar códigos en los padrones oficiales peruanos por padrón, código o nombre: CIE-10 y CPMS del MINSA, UBIGEO del INEI, países y principios activos.",
      inputSchema: z.object({
        catalogCode: z
          .string()
          .nullable()
          .describe(
            "Código del padrón: UBIGEO, CPMS, CIE10, PAIS o ATC. Enviar null para buscar en los clínicos."
          ),
        search: z.string().describe("Texto, código o nombre a buscar"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(25)
          .default(10)
          .describe("Número máximo de resultados"),
      }),
      execute: async ({ catalogCode, search, limit }) => {
        const searchTerm = `%${search}%`;
        // Sin padron indicado se busca en los dos clinicos: son los que el
        // medico necesita al dictar, y mezclar UBIGEO ahi devolveria distritos
        // entre diagnosticos.
        const clinicalCatalogs = [
          PERU_CATALOG_CODES.cie10,
          PERU_CATALOG_CODES.cpms,
        ];

        const filters = [
          eq(peruReferenceEntry.enabled, true),
          catalogCode
            ? eq(peruReferenceEntry.catalogCode, catalogCode)
            : or(
                ...clinicalCatalogs.map((code) =>
                  eq(peruReferenceEntry.catalogCode, code)
                )
              ),
          or(
            like(peruReferenceEntry.code, searchTerm),
            like(peruReferenceEntry.name, searchTerm)
          ),
        ];

        return await db
          .select({
            catalogCode: peruReferenceEntry.catalogCode,
            code: peruReferenceEntry.code,
            level: peruReferenceEntry.level,
            name: peruReferenceEntry.name,
          })
          .from(peruReferenceEntry)
          .where(and(...filters))
          .orderBy(
            asc(peruReferenceEntry.catalogCode),
            asc(peruReferenceEntry.code)
          )
          .limit(limit);
      },
    }),

    list_peru_catalogs: tool({
      description:
        "Listar los padrones oficiales peruanos disponibles, con su autoridad y la norma que los aprueba.",
      inputSchema: z.object({
        search: z
          .string()
          .nullable()
          .describe("Filtro opcional por nombre del padrón"),
        limit: z.number().int().min(1).max(50).default(25),
      }),
      execute: async ({ search, limit }) => {
        const filters = [
          eq(peruReferenceCatalog.isActive, true),
          search ? like(peruReferenceCatalog.name, `%${search}%`) : undefined,
        ].filter((filter) => filter !== undefined);

        const catalogs = await db
          .select({
            authority: peruReferenceCatalog.authority,
            code: peruReferenceCatalog.code,
            description: peruReferenceCatalog.description,
            entryCount: peruReferenceCatalog.entryCount,
            lastLoadedAt: peruReferenceCatalog.lastLoadedAt,
            legalBasis: peruReferenceCatalog.legalBasis,
            name: peruReferenceCatalog.name,
            status: peruReferenceCatalog.status,
          })
          .from(peruReferenceCatalog)
          .where(filters.length > 0 ? and(...filters) : undefined)
          .orderBy(asc(peruReferenceCatalog.code))
          .limit(limit);

        return catalogs.map((catalog) => ({
          ...catalog,
          lastLoadedAt: formatDate(catalog.lastLoadedAt),
        }));
      },
    }),

    search_patients: tool({
      description:
        "Buscar pacientes por nombre o número de documento. Retorna una lista de pacientes que coincidan con el criterio de búsqueda.",
      inputSchema: z.object({
        search: z
          .string()
          .describe(
            "Término de búsqueda: nombre, apellido, o número de documento"
          ),
        siteId: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Sede para acotar la búsqueda cuando el perfil del usuario lo requiera"
          ),
      }),
      execute: async ({ search, siteId }) => {
        const queryDb = options.securityContext?.db ?? db;
        let scopeCondition:
          | ReturnType<typeof patientInListScopeCondition>
          | undefined;

        if (options.securityContext) {
          try {
            const listScope = await requirePatientListScope(
              options.securityContext,
              { siteId }
            );
            scopeCondition = patientInListScopeCondition(queryDb, listScope);
          } catch (error) {
            return {
              error: formatAuthFailure(error),
              success: false,
            };
          }
        }

        const searchCondition = search
          ? or(
              like(patient.firstName, `%${search}%`),
              like(patient.lastName1, `%${search}%`),
              like(patient.primaryDocumentNumber, `%${search}%`)
            )
          : undefined;

        const where =
          scopeCondition && searchCondition
            ? and(scopeCondition, searchCondition)
            : (scopeCondition ?? searchCondition);

        const results = await queryDb
          .select({
            id: patient.id,
            firstName: patient.firstName,
            middleName: patient.middleName,
            lastName1: patient.lastName1,
            lastName2: patient.lastName2,
            primaryDocumentType: patient.primaryDocumentType,
            primaryDocumentNumber: patient.primaryDocumentNumber,
            birthDate: patient.birthDate,
            sexAtBirth: patient.sexAtBirth,
          })
          .from(patient)
          .where(where)
          .orderBy(desc(patient.createdAt))
          .limit(10);

        return results.map((p) => ({
          id: p.id,
          fullName: `${p.firstName}${p.middleName ? ` ${p.middleName}` : ""} ${p.lastName1}${p.lastName2 ? ` ${p.lastName2}` : ""}`,
          document: `${p.primaryDocumentType} ${p.primaryDocumentNumber}`,
          birthDate: new Date(p.birthDate).toLocaleDateString("es-PE"),
          sexAtBirth: p.sexAtBirth,
        }));
      },
    }),

    get_patient: tool({
      description:
        "Obtener información detallada de un paciente por su ID. Incluye datos demográficos.",
      inputSchema: z.object({
        patientId: z.string().describe("ID del paciente"),
      }),
      execute: async ({ patientId }) => {
        const selectedPatientCheck = assertSelectedPatient(patientId);
        if (!selectedPatientCheck.ok) {
          return { error: selectedPatientCheck.error };
        }

        const [found] = await db
          .select()
          .from(patient)
          .where(eq(patient.id, patientId))
          .limit(1);

        if (!found) {
          return { error: "Paciente no encontrado" };
        }
        return {
          id: found.id,
          fullName: `${found.firstName}${found.middleName ? ` ${found.middleName}` : ""} ${found.lastName1}${found.lastName2 ? ` ${found.lastName2}` : ""}`,
          document: `${found.primaryDocumentType} ${found.primaryDocumentNumber}`,
          birthDate: new Date(found.birthDate).toLocaleDateString("es-PE"),
          sexAtBirth: found.sexAtBirth,
          genderIdentity: found.genderIdentity,
          countryCode: found.countryCode,
          ubigeoCode: found.ubigeoCode,
        };
      },
    }),

    get_patient_timeline: tool({
      description:
        "Obtener una línea de tiempo clínica compacta del paciente seleccionado: atenciones, diagnósticos, alergias, medicamentos, documentos, órdenes, interconsultas e incapacidades recientes.",
      inputSchema: z.object({
        patientId: z.string().describe("ID del paciente"),
        limit: z.number().int().min(1).max(20).default(8),
      }),
      execute: async ({ patientId, limit }) => {
        const selectedPatientCheck = assertSelectedPatient(patientId);
        if (!selectedPatientCheck.ok) {
          return { error: selectedPatientCheck.error };
        }

        const [
          encounters,
          allergies,
          medications,
          documents,
          requests,
          incapacities,
        ] = await Promise.all([
          db
            .select()
            .from(encounter)
            .where(eq(encounter.patientId, patientId))
            .orderBy(desc(encounter.startedAt))
            .limit(limit),
          db
            .select()
            .from(allergyIntolerance)
            .where(eq(allergyIntolerance.patientId, patientId))
            .orderBy(desc(allergyIntolerance.recordedAt))
            .limit(limit),
          db
            .select()
            .from(medicationOrder)
            .where(eq(medicationOrder.patientId, patientId))
            .orderBy(desc(medicationOrder.signedAt))
            .limit(limit),
          db
            .select()
            .from(clinicalDocument)
            .where(eq(clinicalDocument.patientId, patientId))
            .orderBy(desc(clinicalDocument.createdAt))
            .limit(limit),
          db
            .select()
            .from(serviceRequest)
            .where(eq(serviceRequest.patientId, patientId))
            .orderBy(desc(serviceRequest.requestedAt))
            .limit(limit),
          db
            .select()
            .from(incapacityCertificate)
            .where(eq(incapacityCertificate.patientId, patientId))
            .orderBy(desc(incapacityCertificate.issuedAt))
            .limit(limit),
        ]);

        const encounterIds = encounters.map((item) => item.id);
        const [diagnoses, procedures, interconsultations] =
          encounterIds.length > 0
            ? await Promise.all([
                db
                  .select()
                  .from(diagnosis)
                  .where(
                    or(
                      ...encounterIds.map((id) => eq(diagnosis.encounterId, id))
                    )
                  )
                  .limit(limit * 4),
                db
                  .select()
                  .from(procedureRecord)
                  .where(
                    or(
                      ...encounterIds.map((id) =>
                        eq(procedureRecord.encounterId, id)
                      )
                    )
                  )
                  .limit(limit * 4),
                db
                  .select()
                  .from(interconsultation)
                  .where(
                    or(
                      ...encounterIds.map((id) =>
                        eq(interconsultation.encounterId, id)
                      )
                    )
                  )
                  .orderBy(desc(interconsultation.requestedAt))
                  .limit(limit),
              ])
            : [[], [], []];

        return {
          allergies: allergies.map((item) => ({
            criticality: item.criticality,
            reactionText: item.reactionText,
            recordedAt: formatDate(item.recordedAt),
            status: item.status,
            substanceCode: item.substanceCode,
          })),
          diagnoses: diagnoses.map((item) => ({
            code: item.code,
            description: item.description,
            diagnosisCertainty: item.diagnosisCertainty,
            encounterId: item.encounterId,
            rank: item.rank,
          })),
          documents: documents.map((item) => ({
            createdAt: formatDate(item.createdAt),
            documentType: item.documentType,
            encounterId: item.encounterId,
            id: item.id,
            status: item.status,
          })),
          encounters: encounters.map((item) => ({
            encounterClass: item.encounterClass,
            endedAt: formatDate(item.endedAt),
            id: item.id,
            reasonForVisit: item.reasonForVisit,
            startedAt: formatDate(item.startedAt),
            status: item.status,
          })),
          incapacities: incapacities.map((item) => ({
            conceptText: item.conceptText,
            endDate: formatDate(item.endDate),
            id: item.id,
            issuedAt: formatDate(item.issuedAt),
            startDate: formatDate(item.startDate),
          })),
          interconsultations: interconsultations.map((item) => ({
            encounterId: item.encounterId,
            id: item.id,
            reasonText: item.reasonText,
            requestedAt: formatDate(item.requestedAt),
            requestedSpecialty: item.requestedSpecialty,
            status: item.status,
          })),
          medications: medications.map((item) => ({
            dose: item.dose,
            durationText: item.durationText,
            frequencyText: item.frequencyText,
            genericName: item.genericName,
            id: item.id,
            signedAt: formatDate(item.signedAt),
            status: item.status,
          })),
          procedures: procedures.map((item) => ({
            procedureCode: item.procedureCode,
            description: item.description,
            encounterId: item.encounterId,
            performedAt: formatDate(item.performedAt),
            status: item.status,
          })),
          serviceRequests: requests.map((item) => ({
            id: item.id,
            priority: item.priority,
            requestCode: item.requestCode,
            requestedAt: formatDate(item.requestedAt),
            requestType: item.requestType,
            status: item.status,
          })),
        };
      },
    }),

    clinical_safety_check: tool({
      description:
        "Revisar alertas clínicas simples antes de una prescripción o plan: alergias activas, medicamentos activos, duplicidad probable, atención activa y profesional prescriptor.",
      inputSchema: z.object({
        patientId: z.string().describe("ID del paciente"),
        proposedMedicationGenericName: z
          .string()
          .nullable()
          .describe("Medicamento propuesto para revisar duplicidad/alergias"),
        encounterId: z
          .string()
          .nullable()
          .describe("Atención que se planea usar, si aplica"),
        prescriberId: z
          .string()
          .nullable()
          .describe("Profesional prescriptor, si aplica"),
      }),
      execute: async ({
        encounterId,
        patientId,
        prescriberId,
        proposedMedicationGenericName,
      }) => {
        const selectedPatientCheck = assertSelectedPatient(patientId);
        if (!selectedPatientCheck.ok) {
          return { error: selectedPatientCheck.error, safeToProceed: false };
        }

        const [allergies, medications, activeEncounter] = await Promise.all([
          db
            .select()
            .from(allergyIntolerance)
            .where(
              and(
                eq(allergyIntolerance.patientId, patientId),
                eq(allergyIntolerance.status, "active")
              )
            )
            .orderBy(desc(allergyIntolerance.recordedAt)),
          db
            .select()
            .from(medicationOrder)
            .where(eq(medicationOrder.patientId, patientId))
            .orderBy(desc(medicationOrder.signedAt)),
          db
            .select()
            .from(encounter)
            .where(
              and(
                eq(encounter.patientId, patientId),
                eq(encounter.status, "in-progress")
              )
            )
            .orderBy(desc(encounter.startedAt))
            .limit(1),
        ]);

        const activeMedications = medications.filter(
          (item) => item.status === "active"
        );
        const currentActiveEncounter = activeEncounter.at(0);
        const warnings = [
          ...collectMedicationSafetyWarnings({
            activeMedications,
            allergies,
            proposedMedicationGenericName,
          }),
          ...(await collectCareContextWarnings({
            activeEncounterFound: Boolean(currentActiveEncounter),
            encounterId,
            patientId,
            prescriberId,
          })),
        ];

        return {
          activeAllergies: allergies.map((item) => ({
            criticality: item.criticality,
            reactionText: item.reactionText,
            substanceCode: item.substanceCode,
          })),
          activeEncounter: currentActiveEncounter
            ? {
                id: currentActiveEncounter.id,
                reasonForVisit: currentActiveEncounter.reasonForVisit,
                startedAt: formatDate(currentActiveEncounter.startedAt),
              }
            : null,
          activeMedications: activeMedications.map((item) => ({
            dose: item.dose,
            frequencyText: item.frequencyText,
            genericName: item.genericName,
            id: item.id,
          })),
          safeToProceed: warnings.length === 0,
          warnings,
        };
      },
    }),

    get_patient_encounters: tool({
      description:
        "Obtener las atenciones (encuentros clínicos) de un paciente, ordenadas por fecha más reciente.",
      inputSchema: z.object({
        patientId: z.string().describe("ID del paciente"),
        limit: z.number().default(10).describe("Número máximo de resultados"),
      }),
      execute: async ({ patientId, limit }) => {
        const selectedPatientCheck = assertSelectedPatient(patientId);
        if (!selectedPatientCheck.ok) {
          return { error: selectedPatientCheck.error };
        }

        const encounters = await db
          .select()
          .from(encounter)
          .where(eq(encounter.patientId, patientId))
          .orderBy(desc(encounter.startedAt))
          .limit(limit);

        return encounters.map((e) => ({
          id: e.id,
          reasonForVisit: e.reasonForVisit,
          status: e.status,
          encounterClass: e.encounterClass,
          startedAt: new Date(e.startedAt).toLocaleDateString("es-PE"),
          endedAt: e.endedAt
            ? new Date(e.endedAt).toLocaleDateString("es-PE")
            : null,
        }));
      },
    }),

    get_patient_diagnoses: tool({
      description:
        "Obtener los diagnósticos (CIE-10) de una atención clínica específica.",
      inputSchema: z.object({
        encounterId: z.string().describe("ID de la atención clínica"),
      }),
      execute: async ({ encounterId }) => {
        const selectedEncounterCheck =
          await assertEncounterForSelectedPatient(encounterId);
        if (!selectedEncounterCheck.ok) {
          return { error: selectedEncounterCheck.error };
        }

        const diagnoses = await db
          .select()
          .from(diagnosis)
          .where(eq(diagnosis.encounterId, encounterId));

        return diagnoses.map((d) => ({
          code: d.code,
          description: d.description,
          diagnosisCertainty: d.diagnosisCertainty,
          rank: d.rank,
        }));
      },
    }),

    get_patient_allergies: tool({
      description:
        "Obtener las alergias registradas de un paciente. CRÍTICO para prescripciones médicas.",
      inputSchema: z.object({
        patientId: z.string().describe("ID del paciente"),
      }),
      execute: async ({ patientId }) => {
        const selectedPatientCheck = assertSelectedPatient(patientId);
        if (!selectedPatientCheck.ok) {
          return { error: selectedPatientCheck.error };
        }

        const allergies = await db
          .select()
          .from(allergyIntolerance)
          .where(eq(allergyIntolerance.patientId, patientId))
          .orderBy(desc(allergyIntolerance.recordedAt));

        return allergies.map((a) => ({
          substanceCode: a.substanceCode,
          criticality: a.criticality,
          reactionText: a.reactionText,
          status: a.status,
        }));
      },
    }),

    get_patient_observations: tool({
      description:
        "Obtener signos vitales y observaciones clínicas de una atención.",
      inputSchema: z.object({
        encounterId: z.string().describe("ID de la atención clínica"),
      }),
      execute: async ({ encounterId }) => {
        const selectedEncounterCheck =
          await assertEncounterForSelectedPatient(encounterId);
        if (!selectedEncounterCheck.ok) {
          return { error: selectedEncounterCheck.error };
        }

        const observations = await db
          .select()
          .from(observation)
          .where(eq(observation.encounterId, encounterId));

        return observations.map((o) => ({
          type: o.observationType,
          valueText: o.valueText,
          valueNum: o.valueNum,
          valueUnit: o.valueUnit,
          observedAt: new Date(o.observedAt).toLocaleDateString("es-PE"),
        }));
      },
    }),

    get_patient_medications: tool({
      description:
        "Obtener las prescripciones/medicamentos de un paciente, ordenadas por fecha más reciente.",
      inputSchema: z.object({
        patientId: z.string().describe("ID del paciente"),
      }),
      execute: async ({ patientId }) => {
        const selectedPatientCheck = assertSelectedPatient(patientId);
        if (!selectedPatientCheck.ok) {
          return { error: selectedPatientCheck.error };
        }

        const medications = await db
          .select()
          .from(medicationOrder)
          .where(eq(medicationOrder.patientId, patientId))
          .orderBy(desc(medicationOrder.signedAt));

        return medications.map((m) => ({
          id: m.id,
          genericName: m.genericName,
          dose: m.dose,
          doseUnit: m.doseUnit,
          route: m.routeCode,
          frequency: m.frequencyText,
          duration: m.durationText,
          status: m.status,
          concentration: m.concentration,
          dosageForm: m.dosageForm,
          indications: m.indications,
          signedAt: new Date(m.signedAt).toLocaleDateString("es-PE"),
        }));
      },
    }),

    get_patient_procedures: tool({
      description: "Obtener los procedimientos (CPMS) de una atención clínica.",
      inputSchema: z.object({
        encounterId: z.string().describe("ID de la atención clínica"),
      }),
      execute: async ({ encounterId }) => {
        const selectedEncounterCheck =
          await assertEncounterForSelectedPatient(encounterId);
        if (!selectedEncounterCheck.ok) {
          return { error: selectedEncounterCheck.error };
        }

        const procedures = await db
          .select()
          .from(procedureRecord)
          .where(eq(procedureRecord.encounterId, encounterId));

        return procedures.map((p) => ({
          procedureCode: p.procedureCode,
          description: p.description,
          status: p.status,
          performedAt: p.performedAt
            ? new Date(p.performedAt).toLocaleDateString("es-PE")
            : null,
        }));
      },
    }),

    create_diagnosis: tool({
      description:
        "Crear un diagnóstico CIE-10 en una atención. Solo usar cuando el usuario pida explícitamente registrar/crear el diagnóstico.",
      inputSchema: z.object({
        code: z.string().describe("Código CIE-10"),
        description: z.string().describe("Descripción del diagnóstico"),
        diagnosisCertainty: z
          .string()
          .describe(
            "Certeza del diagnóstico: PRESUNTIVO, DEFINITIVO o REPETIDO"
          ),
        encounterId: z.string().describe("ID de la atención"),
        onsetAt: z
          .string()
          .nullable()
          .describe("Fecha de inicio en formato ISO o YYYY-MM-DD"),
        rank: z.number().int().nullable().describe("Orden/prioridad"),
      }),
      execute: async (input) => {
        const selectedEncounterCheck = await assertEncounterForSelectedPatient(
          input.encounterId
        );
        if (!selectedEncounterCheck.ok) {
          await recordAuditEvent({
            actionCode: "ai.diagnosis.create.denied",
            encounterId: input.encounterId,
            entityType: "diagnosis",
            resultCode: "denied",
          });
          return { success: false, error: selectedEncounterCheck.error };
        }

        const [targetEncounter] = await db
          .select({ patientId: encounter.patientId })
          .from(encounter)
          .where(eq(encounter.id, input.encounterId))
          .limit(1);

        if (!targetEncounter) {
          return { success: false, error: "Atención no encontrada." };
        }

        const cieEntry = await validatePeruCode(
          db,
          PERU_CATALOG_CODES.cie10,
          input.code,
          { requireEnabled: true }
        );
        if (!isKnownDiagnosisCertainty(input.diagnosisCertainty)) {
          return {
            success: false,
            error: `Certeza diagnóstica inválida: «${input.diagnosisCertainty}».`,
          };
        }

        const [created] = await db
          .insert(diagnosis)
          .values({
            code: input.code,
            codeSystem: "CIE10",
            description: input.description,
            diagnosisCertainty: input.diagnosisCertainty,
            encounterId: input.encounterId,
            id: crypto.randomUUID(),
            onsetAt: parseOptionalToolDate(input.onsetAt),
            rank: input.rank,
            catalogReferenceName: cieEntry.name,
          })
          .returning();

        if (!created) {
          return { success: false, error: "Error al crear el diagnóstico." };
        }

        await recordAuditEvent({
          actionCode: "ai.diagnosis.create",
          encounterId: created.encounterId,
          entityId: created.id,
          entityType: "diagnosis",
          patientId: targetEncounter.patientId,
          resultCode: "success",
        });

        return { diagnosis: created, success: true };
      },
    }),

    create_observation: tool({
      description:
        "Registrar una observación clínica o signo vital en una atención. Solo usar con solicitud explícita del usuario.",
      inputSchema: z.object({
        code: z.string().nullable().describe("Código clínico opcional"),
        codeSystem: z
          .string()
          .nullable()
          .describe("Sistema de código opcional"),
        encounterId: z.string().describe("ID de la atención"),
        observationType: z
          .string()
          .describe("Tipo de observación, ej: blood-pressure, heart-rate"),
        observedAt: z
          .string()
          .describe("Fecha/hora de observación en formato ISO o YYYY-MM-DD"),
        patientId: z.string().describe("ID del paciente"),
        status: z.string().default("final").describe("Estado de observación"),
        valueNum: z.number().nullable().describe("Valor numérico opcional"),
        valueText: z.string().nullable().describe("Valor textual opcional"),
        valueUnit: z.string().nullable().describe("Unidad opcional"),
      }),
      execute: async (input) => {
        const encounterCheck = await assertPatientEncounter(
          input.patientId,
          input.encounterId
        );
        if (!encounterCheck.ok) {
          await recordAuditEvent({
            actionCode: "ai.observation.create.denied",
            encounterId: input.encounterId,
            entityType: "observation",
            patientId: input.patientId,
            resultCode: "denied",
          });
          return { success: false, error: encounterCheck.error };
        }

        const [created] = await db
          .insert(observation)
          .values({
            code: input.code,
            codeSystem: input.codeSystem,
            encounterId: input.encounterId,
            id: crypto.randomUUID(),
            observationType: input.observationType,
            observedAt: parseToolDate(input.observedAt),
            patientId: input.patientId,
            status: input.status,
            valueNum: input.valueNum,
            valueText: input.valueText,
            valueUnit: input.valueUnit,
          })
          .returning();

        if (!created) {
          return { success: false, error: "Error al crear la observación." };
        }

        await recordAuditEvent({
          actionCode: "ai.observation.create",
          encounterId: created.encounterId,
          entityId: created.id,
          entityType: "observation",
          patientId: created.patientId,
          resultCode: "success",
        });

        return { observation: created, success: true };
      },
    }),

    create_procedure: tool({
      description:
        "Registrar un procedimiento CPMS en una atención. Solo usar cuando el usuario pida explícitamente registrar el procedimiento.",
      inputSchema: z.object({
        procedureCode: z.string().describe("Código CPMS del MINSA"),
        description: z.string().describe("Descripción del procedimiento"),
        encounterId: z.string().describe("ID de la atención"),
        patientId: z.string().describe("ID del paciente"),
        performedAt: z
          .string()
          .nullable()
          .describe("Fecha de realización en formato ISO o YYYY-MM-DD"),
        performerId: z.string().nullable().describe("Profesional ejecutor"),
        status: z.string().default("completed").describe("Estado"),
      }),
      execute: async (input) => {
        const encounterCheck = await assertPatientEncounter(
          input.patientId,
          input.encounterId
        );
        if (!encounterCheck.ok) {
          await recordAuditEvent({
            actionCode: "ai.procedure.create.denied",
            encounterId: input.encounterId,
            entityType: "procedure_record",
            patientId: input.patientId,
            resultCode: "denied",
          });
          return { success: false, error: encounterCheck.error };
        }

        if (input.performerId) {
          const practitionerCheck = await assertActivePractitioner(
            input.performerId
          );
          if (!practitionerCheck.ok) {
            return { success: false, error: practitionerCheck.error };
          }
        }

        const cpmsEntry = await validatePeruCode(
          db,
          PERU_CATALOG_CODES.cpms,
          input.procedureCode,
          { requireEnabled: true }
        );

        const [created] = await db
          .insert(procedureRecord)
          .values({
            procedureCode: input.procedureCode,
            description: input.description,
            encounterId: input.encounterId,
            id: crypto.randomUUID(),
            patientId: input.patientId,
            performedAt: parseOptionalToolDate(input.performedAt),
            performerId: input.performerId,
            catalogReferenceName: cpmsEntry.name,
            status: input.status,
          })
          .returning();

        if (!created) {
          return { success: false, error: "Error al crear el procedimiento." };
        }

        await recordAuditEvent({
          actionCode: "ai.procedure.create",
          encounterId: created.encounterId,
          entityId: created.id,
          entityType: "procedure_record",
          patientId: created.patientId,
          resultCode: "success",
        });

        return { procedure: created, success: true };
      },
    }),

    create_medication_order: tool({
      description:
        "Crear una nueva orden de medicación/prescripción para un paciente. REQUIERE: patientId, encounterId, prescriberId, y todos los campos del medicamento.",
      inputSchema: z.object({
        patientId: z.string().describe("ID del paciente"),
        encounterId: z.string().describe("ID de la atención clínica activa"),
        prescriberId: z.string().describe("ID del profesional que prescribe"),
        genericName: z.string().describe("Nombre genérico del medicamento"),
        concentration: z.string().describe("Concentración (ej: 500mg)"),
        dosageForm: z
          .string()
          .describe("Forma farmacéutica (ej: Tableta, Cápsula, Jarabe)"),
        dose: z.string().describe("Dosis (ej: 1 tableta, 10ml)"),
        // Posologia estructurada: sin ella la dosis maxima no se puede
        // comprobar, y el asistente debe pedirla en vez de omitirla en
        // silencio.
        doseAmount: z
          .number()
          .positive()
          .nullable()
          .describe(
            "Cantidad de principio activo por toma, en numero (ej: 500 para 500 mg). Null si no aplica."
          ),
        doseAmountUnit: z
          .string()
          .nullable()
          .describe("Unidad de doseAmount: mg, g, mcg, UI o mL."),
        dosesPerDay: z
          .number()
          .int()
          .positive()
          .nullable()
          .describe(
            "Tomas al dia (ej: 3 para cada 8 horas). Null si no aplica."
          ),
        doseUnit: z.string().nullable().describe("Unidad de dosis"),
        routeCode: z
          .string()
          .describe("Vía de administración (ej: Oral, IV, IM)"),
        frequencyText: z
          .string()
          .describe("Frecuencia (ej: Cada 8 horas, Cada 12 horas)"),
        durationText: z
          .string()
          .describe("Duración del tratamiento (ej: 7 días, 30 días)"),
        quantityTotal: z
          .string()
          .describe("Cantidad total a dispensar (ej: 21 tabletas)"),
        indications: z
          .string()
          .nullable()
          .describe("Indicaciones adicionales para el paciente"),
        atcCode: z.string().nullable().describe("Código ATC del medicamento"),
        diagnosisId: z
          .string()
          .nullable()
          .describe("ID del diagnóstico asociado"),
      }),
      execute: async (input) => {
        const selectedPatientCheck = assertSelectedPatient(input.patientId);
        if (!selectedPatientCheck.ok) {
          await recordAuditEvent({
            actionCode: "ai.medication_order.create.denied",
            patientId: input.patientId,
            encounterId: input.encounterId,
            entityType: "medication_order",
            resultCode: "denied",
          });
          return { success: false, error: selectedPatientCheck.error };
        }

        const [targetEncounter] = await db
          .select({ patientId: encounter.patientId, status: encounter.status })
          .from(encounter)
          .where(eq(encounter.id, input.encounterId))
          .limit(1);

        if (!targetEncounter || targetEncounter.patientId !== input.patientId) {
          await recordAuditEvent({
            actionCode: "ai.medication_order.create.failed",
            patientId: input.patientId,
            encounterId: input.encounterId,
            entityType: "medication_order",
            resultCode: "failed",
          });
          return {
            success: false,
            error:
              "La atención indicada no existe o no pertenece al paciente seleccionado.",
          };
        }

        const [targetPractitioner] = await db
          .select({ id: practitioner.id, active: practitioner.active })
          .from(practitioner)
          .where(eq(practitioner.id, input.prescriberId))
          .limit(1);

        if (!targetPractitioner?.active) {
          await recordAuditEvent({
            actionCode: "ai.medication_order.create.failed",
            patientId: input.patientId,
            encounterId: input.encounterId,
            entityType: "medication_order",
            resultCode: "failed",
          });
          return {
            success: false,
            error: "El profesional prescriptor no existe o no está activo.",
          };
        }

        // El asistente escribe por la via directa, sin pasar por el router:
        // sin esta comprobacion aqui, la barrera de alergia existiria en la
        // pantalla y no en la mitad del sistema que escribe sola.
        //
        // Y aqui no hay excepcion posible: seguir adelante pese a una alergia
        // exige una justificacion clinica firmada por quien prescribe, y el
        // asistente no puede firmarla en su nombre. Solo puede negarse.
        const patientAllergies = await db
          .select({
            codeSystem: allergyIntolerance.codeSystem,
            criticality: allergyIntolerance.criticality,
            id: allergyIntolerance.id,
            reactionText: allergyIntolerance.reactionText,
            status: allergyIntolerance.status,
            substanceCode: allergyIntolerance.substanceCode,
          })
          .from(allergyIntolerance)
          .where(eq(allergyIntolerance.patientId, input.patientId));

        const barriers = await runPrescriptionBarriers({
          allergies: patientAllergies,
          atcCode: input.atcCode,
          db,
          dose: {
            amount: input.doseAmount ?? null,
            perDay: input.dosesPerDay ?? null,
            unit: input.doseAmountUnit ?? null,
          },
          patientId: input.patientId,
        });

        if (barriers.blocked) {
          await recordAuditEvent({
            actionCode: barriers.blocked.actionCode,
            patientId: input.patientId,
            encounterId: input.encounterId,
            entityType: "medication_order",
            reasonCode: barriers.blocked.detail,
            resultCode: "denied",
          });
          return {
            success: false,
            error: `No se creó la prescripción: ${input.genericName} ${barriers.blocked.summary}. ${barriers.blocked.detail} Si aun así procede, debe prescribirse desde la historia, donde queda registrada la justificación clínica del prescriptor.`,
          };
        }

        const { allergyCheck, interactionCheck, maxDoseCheck } = barriers;

        const [created] = await db
          .insert(medicationOrder)
          .values({
            allergyCheckDetail:
              allergyCheck.status === "unverifiable"
                ? `No se pudo comprobar: ${allergyCheck.unverifiable.map((item) => allergenName(item.substanceCode)).join("; ")}.`
                : null,
            allergyCheckStatus: allergyCheck.status,
            id: crypto.randomUUID(),
            interactionCheckDetail: describeInteractionCheck(interactionCheck),
            interactionCheckStatus: interactionCheck.status,
            doseAmount: input.doseAmount ?? null,
            doseAmountUnit: input.doseAmountUnit ?? null,
            dosesPerDay: input.dosesPerDay ?? null,
            maxDoseCheckDetail: describeMaxDoseCheck(maxDoseCheck),
            maxDoseCheckStatus: maxDoseCheck.status,
            patientId: input.patientId,
            encounterId: input.encounterId,
            prescriberId: input.prescriberId,
            genericName: input.genericName,
            concentration: input.concentration,
            dosageForm: input.dosageForm,
            dose: input.dose,
            doseUnit: input.doseUnit,
            routeCode: input.routeCode,
            frequencyText: input.frequencyText,
            durationText: input.durationText,
            quantityTotal: input.quantityTotal,
            indications: input.indications,
            atcCode: input.atcCode,
            diagnosisId: input.diagnosisId,
            status: "active",
            signedAt: new Date(),
          })
          .returning();

        if (!created) {
          await recordAuditEvent({
            actionCode: "ai.medication_order.create.failed",
            patientId: input.patientId,
            encounterId: input.encounterId,
            entityType: "medication_order",
            resultCode: "failed",
          });
          return { success: false, error: "Error al crear la prescripción" };
        }

        await recordAuditEvent({
          actionCode: "ai.medication_order.create",
          patientId: created.patientId,
          encounterId: created.encounterId,
          entityType: "medication_order",
          entityId: created.id,
          resultCode: "success",
        });

        return {
          success: true,
          medicationOrderId: created.id,
          message: `Prescripción creada: ${created.genericName} ${created.dose} ${created.frequencyText} por ${created.durationText}. Estado: ${created.status}`,
          prescription: {
            atcCode: created.atcCode,
            concentration: created.concentration,
            dosageForm: created.dosageForm,
            dose: created.dose,
            doseUnit: created.doseUnit,
            durationText: created.durationText,
            frequencyText: created.frequencyText,
            genericName: created.genericName,
            id: created.id,
            indications: created.indications,
            patientId: created.patientId,
            prescriberId: created.prescriberId,
            quantityTotal: created.quantityTotal,
            routeCode: created.routeCode,
            signedAt: created.signedAt.toISOString(),
            status: created.status,
          },
        };
      },
    }),

    get_active_encounter: tool({
      description:
        "Obtener la atención activa (en progreso) más reciente de un paciente.",
      inputSchema: z.object({
        patientId: z.string().describe("ID del paciente"),
      }),
      execute: async ({ patientId }) => {
        const selectedPatientCheck = assertSelectedPatient(patientId);
        if (!selectedPatientCheck.ok) {
          return { found: false, message: selectedPatientCheck.error };
        }

        const [activeEncounter] = await db
          .select()
          .from(encounter)
          .where(
            and(
              eq(encounter.patientId, patientId),
              eq(encounter.status, "in-progress")
            )
          )
          .orderBy(desc(encounter.startedAt))
          .limit(1);

        if (!activeEncounter) {
          return {
            found: false,
            message: "No hay atención activa para este paciente",
          };
        }

        return {
          found: true,
          id: activeEncounter.id,
          reasonForVisit: activeEncounter.reasonForVisit,
          startedAt: new Date(activeEncounter.startedAt).toLocaleDateString(
            "es-PE"
          ),
          encounterClass: activeEncounter.encounterClass,
        };
      },
    }),

    list_clinical_documents: tool({
      description:
        "Listar documentos clínicos de un paciente o atención para ubicar evoluciones, notas, epicrisis u otros soportes.",
      inputSchema: z.object({
        encounterId: z.string().nullable().describe("Filtro por atención"),
        limit: z.number().int().min(1).max(25).default(10),
        patientId: z.string().describe("ID del paciente"),
      }),
      execute: async ({ encounterId, limit, patientId }) => {
        const selectedPatientCheck = assertSelectedPatient(patientId);
        if (!selectedPatientCheck.ok) {
          return { error: selectedPatientCheck.error };
        }

        if (encounterId) {
          const encounterCheck = await assertPatientEncounter(
            patientId,
            encounterId
          );
          if (!encounterCheck.ok) {
            return { error: encounterCheck.error };
          }
        }

        const filters = [
          eq(clinicalDocument.patientId, patientId),
          encounterId
            ? eq(clinicalDocument.encounterId, encounterId)
            : undefined,
        ].filter((filter) => filter !== undefined);

        const documents = await db
          .select()
          .from(clinicalDocument)
          .where(and(...filters))
          .orderBy(desc(clinicalDocument.createdAt))
          .limit(limit);

        return documents.map((item) => ({
          createdAt: formatDate(item.createdAt),
          documentType: item.documentType,
          encounterId: item.encounterId,
          id: item.id,
          status: item.status,
        }));
      },
    }),

    get_clinical_document: tool({
      description:
        "Obtener el contenido, versión actual, secciones y hash de un documento clínico.",
      inputSchema: z.object({
        documentId: z.string().describe("ID del documento clínico"),
      }),
      execute: async ({ documentId }) => {
        const [doc] = await db
          .select()
          .from(clinicalDocument)
          .where(eq(clinicalDocument.id, documentId))
          .limit(1);

        if (!doc) {
          return { error: CHAT_ACCESS_DENIED_MESSAGE };
        }

        const selectedPatientCheck = assertSelectedPatient(doc.patientId);
        if (!selectedPatientCheck.ok) {
          return { error: selectedPatientCheck.error };
        }

        const [version] = doc.currentVersionId
          ? await db
              .select()
              .from(clinicalDocumentVersion)
              .where(eq(clinicalDocumentVersion.id, doc.currentVersionId))
              .limit(1)
          : [];
        const sections = version
          ? await db
              .select()
              .from(documentSection)
              .where(eq(documentSection.documentVersionId, version.id))
              .orderBy(asc(documentSection.sectionOrder))
          : [];

        await recordAuditEvent({
          actionCode: "ai.clinical_document.read",
          encounterId: doc.encounterId,
          entityId: doc.id,
          entityType: "clinical_document",
          patientId: doc.patientId,
          resultCode: "success",
        });

        return {
          document: {
            createdAt: formatDate(doc.createdAt),
            documentType: doc.documentType,
            encounterId: doc.encounterId,
            id: doc.id,
            patientId: doc.patientId,
            status: doc.status,
          },
          sections,
          version: version
            ? {
                createdAt: formatDate(version.createdAt),
                hashSha256: version.hashSha256,
                id: version.id,
                isCurrent: version.isCurrent,
                payloadJson: version.payloadJson,
                signedAt: formatDate(version.signedAt),
                textRendered: version.textRendered,
                versionNo: version.versionNo,
              }
            : null,
        };
      },
    }),

    draft_clinical_document: tool({
      description:
        "Crear un borrador de documento clínico con secciones estructuradas. No firma documentos. Solo usar con solicitud explícita del usuario.",
      inputSchema: z.object({
        authorPractitionerId: z.string().describe("Profesional autor"),
        documentType: z.string().describe("Tipo de documento clínico"),
        encounterId: z.string().describe("ID de la atención"),
        patientId: z.string().describe("ID del paciente"),
        payloadJson: z.record(z.string(), z.unknown()),
        sections: z.array(
          z.object({
            sectionCode: z.string(),
            sectionOrder: z.number().int(),
            sectionPayloadJson: z.record(z.string(), z.unknown()),
          })
        ),
        textRendered: z.string().nullable().describe("Texto renderizado"),
      }),
      execute: async (input) => {
        if (!options.userId) {
          return {
            success: false,
            error: "No hay usuario autenticado para crear el documento.",
          };
        }

        const encounterCheck = await assertPatientEncounter(
          input.patientId,
          input.encounterId
        );
        if (!encounterCheck.ok) {
          await recordAuditEvent({
            actionCode: "ai.clinical_document.draft.denied",
            encounterId: input.encounterId,
            entityType: "clinical_document",
            patientId: input.patientId,
            resultCode: "denied",
          });
          return { success: false, error: encounterCheck.error };
        }

        const practitionerCheck = await assertActivePractitioner(
          input.authorPractitionerId
        );
        if (!practitionerCheck.ok) {
          return { success: false, error: practitionerCheck.error };
        }

        const payloadJson = input.payloadJson as JsonRecord;
        const hash = await computeSha256(JSON.stringify(payloadJson));
        const created = await db.transaction(async (tx) => {
          const [doc] = await tx
            .insert(clinicalDocument)
            .values({
              createdBy: options.userId as string,
              currentVersionId: null,
              documentType: input.documentType,
              encounterId: input.encounterId,
              id: crypto.randomUUID(),
              patientId: input.patientId,
              status: "draft",
            })
            .returning();

          if (!doc) {
            return null;
          }

          const [version] = await tx
            .insert(clinicalDocumentVersion)
            .values({
              authorPractitionerId: input.authorPractitionerId,
              authorUserId: options.userId as string,
              documentId: doc.id,
              hashSha256: hash,
              id: crypto.randomUUID(),
              isCurrent: true,
              payloadJson,
              textRendered: input.textRendered,
              versionNo: 1,
            })
            .returning();

          if (!version) {
            return null;
          }

          if (input.sections.length > 0) {
            await tx.insert(documentSection).values(
              input.sections.map((section) => ({
                documentVersionId: version.id,
                id: crypto.randomUUID(),
                sectionCode: section.sectionCode,
                sectionOrder: section.sectionOrder,
                sectionPayloadJson: section.sectionPayloadJson as JsonRecord,
              }))
            );
          }

          const [updatedDoc] = await tx
            .update(clinicalDocument)
            .set({ currentVersionId: version.id })
            .where(eq(clinicalDocument.id, doc.id))
            .returning();

          return updatedDoc ? { document: updatedDoc, version } : null;
        });

        if (!created) {
          return {
            success: false,
            error: "Error al crear el borrador de documento clínico.",
          };
        }

        await recordAuditEvent({
          actionCode: "ai.clinical_document.draft.create",
          encounterId: created.document.encounterId,
          entityId: created.document.id,
          entityType: "clinical_document",
          patientId: created.document.patientId,
          resultCode: "success",
        });

        return {
          documentId: created.document.id,
          message:
            "Borrador de documento clínico creado. Requiere revisión y firma manual.",
          success: true,
          versionId: created.version.id,
        };
      },
    }),

    list_service_requests: tool({
      description:
        "Listar órdenes de servicio y ayudas diagnósticas de un paciente o atención.",
      inputSchema: z.object({
        encounterId: z.string().nullable(),
        limit: z.number().int().min(1).max(25).default(10),
        patientId: z.string().describe("ID del paciente"),
      }),
      execute: async ({ encounterId, limit, patientId }) => {
        const selectedPatientCheck = assertSelectedPatient(patientId);
        if (!selectedPatientCheck.ok) {
          return { error: selectedPatientCheck.error };
        }

        const filters = [
          eq(serviceRequest.patientId, patientId),
          encounterId ? eq(serviceRequest.encounterId, encounterId) : undefined,
        ].filter((filter) => filter !== undefined);

        const requests = await db
          .select()
          .from(serviceRequest)
          .where(and(...filters))
          .orderBy(desc(serviceRequest.requestedAt))
          .limit(limit);

        return requests.map((item) => ({
          encounterId: item.encounterId,
          id: item.id,
          priority: item.priority,
          requestCode: item.requestCode,
          requestedAt: formatDate(item.requestedAt),
          requestedBy: item.requestedBy,
          requestType: item.requestType,
          status: item.status,
        }));
      },
    }),

    create_service_request: tool({
      description:
        "Crear una orden de servicio/ayuda diagnóstica. Solo usar cuando el usuario lo pida explícitamente.",
      inputSchema: z.object({
        encounterId: z.string(),
        patientId: z.string(),
        priority: z.string().default("routine"),
        requestCode: z.string(),
        requestType: z.string(),
        requestedBy: z.string(),
        catalogCode: z
          .string()
          .nullable()
          .describe(
            "Padrón contra el que validar requestCode; normalmente CPMS"
          ),
      }),
      execute: async (input) => {
        const encounterCheck = await assertPatientEncounter(
          input.patientId,
          input.encounterId
        );
        if (!encounterCheck.ok) {
          await recordAuditEvent({
            actionCode: "ai.service_request.create.denied",
            encounterId: input.encounterId,
            entityType: "service_request",
            patientId: input.patientId,
            resultCode: "denied",
          });
          return { success: false, error: encounterCheck.error };
        }

        const practitionerCheck = await assertActivePractitioner(
          input.requestedBy
        );
        if (!practitionerCheck.ok) {
          return { success: false, error: practitionerCheck.error };
        }

        if (input.catalogCode) {
          await validatePeruCode(db, input.catalogCode, input.requestCode, {
            requireEnabled: true,
          });
        }

        const [created] = await db
          .insert(serviceRequest)
          .values({
            encounterId: input.encounterId,
            id: crypto.randomUUID(),
            patientId: input.patientId,
            priority: input.priority,
            requestCode: input.requestCode,
            requestedAt: new Date(),
            requestedBy: input.requestedBy,
            requestType: input.requestType,
            status: "active",
          })
          .returning();

        if (!created) {
          return { success: false, error: "Error al crear la orden." };
        }

        await recordAuditEvent({
          actionCode: "ai.service_request.create",
          encounterId: created.encounterId,
          entityId: created.id,
          entityType: "service_request",
          patientId: created.patientId,
          resultCode: "success",
        });

        return { serviceRequest: created, success: true };
      },
    }),

    get_diagnostic_report: tool({
      description:
        "Consultar el reporte diagnóstico asociado a una orden de servicio.",
      inputSchema: z.object({
        requestId: z.string().describe("ID de la orden de servicio"),
      }),
      execute: async ({ requestId }) => {
        const [request] = await db
          .select()
          .from(serviceRequest)
          .where(eq(serviceRequest.id, requestId))
          .limit(1);

        if (!request) {
          return { error: CHAT_ACCESS_DENIED_MESSAGE };
        }

        const selectedPatientCheck = assertSelectedPatient(request.patientId);
        if (!selectedPatientCheck.ok) {
          return { error: selectedPatientCheck.error };
        }

        const [report] = await db
          .select()
          .from(diagnosticReport)
          .where(eq(diagnosticReport.requestId, requestId))
          .limit(1);

        if (!report) {
          return { found: false, message: "No hay reporte diagnóstico." };
        }

        return {
          found: true,
          report: {
            conclusionText: report.conclusionText,
            encounterId: report.encounterId,
            id: report.id,
            issuedAt: formatDate(report.issuedAt),
            reportType: report.reportType,
            status: report.status,
          },
        };
      },
    }),

    create_interconsultation: tool({
      description:
        "Crear una interconsulta/remisión. Solo usar cuando el usuario lo pida explícitamente.",
      inputSchema: z.object({
        encounterId: z.string(),
        patientId: z.string(),
        reasonText: z.string(),
        requestedBy: z.string(),
        requestedSpecialty: z.string(),
      }),
      execute: async (input) => {
        const encounterCheck = await assertPatientEncounter(
          input.patientId,
          input.encounterId
        );
        if (!encounterCheck.ok) {
          await recordAuditEvent({
            actionCode: "ai.interconsultation.create.denied",
            encounterId: input.encounterId,
            entityType: "interconsultation",
            patientId: input.patientId,
            resultCode: "denied",
          });
          return { success: false, error: encounterCheck.error };
        }

        const practitionerCheck = await assertActivePractitioner(
          input.requestedBy
        );
        if (!practitionerCheck.ok) {
          return { success: false, error: practitionerCheck.error };
        }

        const [created] = await db
          .insert(interconsultation)
          .values({
            encounterId: input.encounterId,
            id: crypto.randomUUID(),
            reasonText: input.reasonText,
            requestedAt: new Date(),
            requestedBy: input.requestedBy,
            requestedSpecialty: input.requestedSpecialty,
            status: "requested",
          })
          .returning();

        if (!created) {
          return {
            success: false,
            error: "Error al crear la interconsulta.",
          };
        }

        await recordAuditEvent({
          actionCode: "ai.interconsultation.create",
          encounterId: created.encounterId,
          entityId: created.id,
          entityType: "interconsultation",
          patientId: input.patientId,
          resultCode: "success",
        });

        return { interconsultation: created, success: true };
      },
    }),

    create_incapacity_certificate: tool({
      description:
        "Crear certificado de incapacidad. Solo usar con solicitud explícita, fechas concretas y concepto clínico.",
      inputSchema: z.object({
        conceptText: z.string(),
        destinationEntity: z.string().nullable(),
        encounterId: z.string(),
        endDate: z.string().describe("Fecha final en formato ISO o YYYY-MM-DD"),
        issuedBy: z.string(),
        patientId: z.string(),
        startDate: z
          .string()
          .describe("Fecha inicial en formato ISO o YYYY-MM-DD"),
      }),
      execute: async (input) => {
        const encounterCheck = await assertPatientEncounter(
          input.patientId,
          input.encounterId
        );
        if (!encounterCheck.ok) {
          await recordAuditEvent({
            actionCode: "ai.incapacity_certificate.create.denied",
            encounterId: input.encounterId,
            entityType: "incapacity_certificate",
            patientId: input.patientId,
            resultCode: "denied",
          });
          return { success: false, error: encounterCheck.error };
        }

        const startDate = parseToolDate(input.startDate);
        const endDate = parseToolDate(input.endDate);

        if (endDate < startDate) {
          return {
            success: false,
            error: "La fecha final no puede ser anterior a la fecha inicial.",
          };
        }

        const practitionerCheck = await assertActivePractitioner(
          input.issuedBy
        );
        if (!practitionerCheck.ok) {
          return { success: false, error: practitionerCheck.error };
        }

        const now = new Date();
        const [created] = await db
          .insert(incapacityCertificate)
          .values({
            conceptText: input.conceptText,
            destinationEntity: input.destinationEntity,
            encounterId: input.encounterId,
            endDate,
            id: crypto.randomUUID(),
            issuedAt: now,
            issuedBy: input.issuedBy,
            patientId: input.patientId,
            signedAt: now,
            startDate,
          })
          .returning();

        if (!created) {
          return {
            success: false,
            error: "Error al crear el certificado de incapacidad.",
          };
        }

        await recordAuditEvent({
          actionCode: "ai.incapacity_certificate.create",
          encounterId: created.encounterId,
          entityId: created.id,
          entityType: "incapacity_certificate",
          patientId: created.patientId,
          resultCode: "success",
        });

        return { incapacityCertificate: created, success: true };
      },
    }),

    list_consents: tool({
      description:
        "Consultar consentimientos informados y autorizaciones de divulgación del paciente.",
      inputSchema: z.object({
        patientId: z.string(),
      }),
      execute: async ({ patientId }) => {
        const selectedPatientCheck = assertSelectedPatient(patientId);
        if (!selectedPatientCheck.ok) {
          return { error: selectedPatientCheck.error };
        }

        const [consents, disclosures] = await Promise.all([
          db
            .select()
            .from(consentRecord)
            .where(eq(consentRecord.patientId, patientId))
            .orderBy(desc(consentRecord.signedAt)),
          db
            .select()
            .from(dataDisclosureAuthorization)
            .where(eq(dataDisclosureAuthorization.patientId, patientId))
            .orderBy(desc(dataDisclosureAuthorization.grantedAt)),
        ]);

        return {
          consents: consents.map((item) => ({
            consentType: item.consentType,
            decision: item.decision,
            expiresAt: formatDate(item.expiresAt),
            id: item.id,
            procedureCode: item.procedureCode,
            revokedAt: formatDate(item.revokedAt),
            signedAt: formatDate(item.signedAt),
          })),
          dataDisclosures: disclosures.map((item) => ({
            expiresAt: formatDate(item.expiresAt),
            grantedAt: formatDate(item.grantedAt),
            id: item.id,
            legalBasis: item.legalBasis,
            purposeCode: item.purposeCode,
            revokedAt: formatDate(item.revokedAt),
            scopeJson: item.scopeJson,
            thirdPartyName: item.thirdPartyName,
          })),
        };
      },
    }),

    list_attachments: tool({
      description:
        "Listar anexos documentales enlazados a paciente, atención, documento u otra entidad clínica. No descarga binarios.",
      inputSchema: z.object({
        linkedEntityId: z.string(),
        linkedEntityType: z.string(),
        limit: z.number().int().min(1).max(25).default(10),
      }),
      execute: async ({ limit, linkedEntityId, linkedEntityType }) => {
        const scopeCheck = await assertAttachmentScope(
          linkedEntityType,
          linkedEntityId
        );
        if (!scopeCheck.ok) {
          return { error: scopeCheck.error };
        }

        const links = await db
          .select({
            binaryId: attachmentLink.binaryId,
            capturedAt: attachmentLink.capturedAt,
            classification: attachmentLink.classification,
            hashSha256: binaryObject.hashSha256,
            id: attachmentLink.id,
            linkedEntityId: attachmentLink.linkedEntityId,
            linkedEntityType: attachmentLink.linkedEntityType,
            mimeType: binaryObject.mimeType,
            sizeBytes: binaryObject.sizeBytes,
            title: attachmentLink.title,
          })
          .from(attachmentLink)
          .innerJoin(binaryObject, eq(attachmentLink.binaryId, binaryObject.id))
          .where(
            and(
              eq(attachmentLink.linkedEntityType, linkedEntityType),
              eq(attachmentLink.linkedEntityId, linkedEntityId)
            )
          )
          .orderBy(desc(attachmentLink.capturedAt))
          .limit(limit);

        return links.map((item) => ({
          ...item,
          capturedAt: formatDate(item.capturedAt),
        }));
      },
    }),

    list_patient_documents: tool({
      description:
        "Listar documentos adjuntos de un paciente. Retorna metadatos compactos (sin contenido). Útil para saber qué documentos están disponibles y si tienen resumen generado.",
      inputSchema: z.object({
        patientId: z.string().describe("ID del paciente"),
        limit: z.number().int().min(1).max(25).default(10),
      }),
      execute: async ({ patientId, limit }) => {
        if (!options.selectedPatientId) {
          return {
            error:
              "Selecciona un paciente antes de consultar documentos adjuntos.",
          };
        }

        const scopeCheck = assertSelectedPatient(patientId);
        if (!scopeCheck.ok) {
          return { error: scopeCheck.error };
        }

        const docs = await db
          .select({
            createdAt: patientDocument.createdAt,
            id: patientDocument.id,
            mimeType: patientDocument.mimeType,
            originalFileName: patientDocument.originalFileName,
            sizeBytes: patientDocument.sizeBytes,
            status: patientDocument.status,
            summaryText: patientDocument.summaryText,
          })
          .from(patientDocument)
          .where(eq(patientDocument.patientId, patientId))
          .orderBy(desc(patientDocument.createdAt))
          .limit(limit);

        return docs.map((d) => ({
          createdAt: formatDate(d.createdAt),
          hasSummary: d.summaryText != null,
          id: d.id,
          mimeType: d.mimeType,
          originalFileName: d.originalFileName,
          sizeBytes: d.sizeBytes,
          status: d.status,
        }));
      },
    }),

    get_patient_document_summary: tool({
      description:
        "Obtener el resumen de IA de un documento adjunto del paciente. El resumen ayuda a la navegación y comprensión del documento; no reemplaza el criterio médico ni la revisión directa del archivo.",
      inputSchema: z.object({
        documentId: z.string().describe("ID del documento adjunto"),
      }),
      execute: async ({ documentId }) => {
        const scopeCheck = await assertPatientDocumentScope(
          documentId,
          "get_patient_document_summary"
        );
        if (!scopeCheck.ok) {
          return { error: scopeCheck.error };
        }

        const [doc] = await db
          .select({
            errorMessage: patientDocument.errorMessage,
            originalFileName: patientDocument.originalFileName,
            status: patientDocument.status,
            summaryJson: patientDocument.summaryJson,
            summaryText: patientDocument.summaryText,
          })
          .from(patientDocument)
          .where(eq(patientDocument.id, documentId))
          .limit(1);

        if (!doc) {
          console.info("[ai-chat] patient document missing after scope check", {
            documentId,
          });
          return { error: CHAT_ACCESS_DENIED_MESSAGE };
        }

        return {
          errorMessage: doc.errorMessage,
          originalFileName: doc.originalFileName,
          status: doc.status,
          summaryJson: doc.summaryJson,
          summaryText: doc.summaryText,
        };
      },
    }),

    get_patient_document_text: tool({
      description:
        "Obtener el texto extraído de un documento adjunto del paciente (solo cuando esté disponible). El contenido está truncado a 4.000 caracteres. No reemplaza la revisión directa del archivo.",
      inputSchema: z.object({
        documentId: z.string().describe("ID del documento adjunto"),
      }),
      execute: async ({ documentId }) => {
        const scopeCheck = await assertPatientDocumentScope(
          documentId,
          "get_patient_document_text"
        );
        if (!scopeCheck.ok) {
          return { error: scopeCheck.error };
        }

        const [doc] = await db
          .select({
            extractedText: patientDocument.extractedText,
            mimeType: patientDocument.mimeType,
            originalFileName: patientDocument.originalFileName,
            status: patientDocument.status,
          })
          .from(patientDocument)
          .where(eq(patientDocument.id, documentId))
          .limit(1);

        if (!doc) {
          console.info("[ai-chat] patient document missing after scope check", {
            documentId,
          });
          return { error: CHAT_ACCESS_DENIED_MESSAGE };
        }

        const MAX_TEXT_LENGTH = 4000;
        const text =
          doc.extractedText && doc.extractedText.length > MAX_TEXT_LENGTH
            ? `${doc.extractedText.slice(0, MAX_TEXT_LENGTH)}\n\n[Texto truncado por límite de contexto.]`
            : doc.extractedText;

        return {
          mimeType: doc.mimeType,
          originalFileName: doc.originalFileName,
          status: doc.status,
          text,
        };
      },
    }),

    list_practitioners: tool({
      description: "Listar profesionales de salud disponibles en el sistema.",
      inputSchema: z.object({
        limit: z.number().default(20).describe("Número máximo de resultados"),
      }),
      execute: async ({ limit }) => {
        const practitioners = await db.select().from(practitioner).limit(limit);

        return practitioners.map((p) => ({
          id: p.id,
          fullName: p.fullName,
          documentType: p.documentType,
          documentNumber: p.documentNumber,
          professionalRegistryNumber: p.professionalRegistryNumber,
          active: p.active,
        }));
      },
    }),
  };

  return withToolObservability(tools, {
    securityContext: options.securityContext,
    selectedPatientId: options.selectedPatientId,
  });
}

export type MedicalTools = ReturnType<typeof createMedicalTools>;

export interface MedicalAgentConfig {
  agent: ToolLoopAgent<never, MedicalTools>;
  systemPrompt: string;
  tools: MedicalTools;
}

/**
 * Tools that require client-side UI interaction (no execute function).
 * The agent calls these when it needs the user to pick a date, practitioner, or encounter.
 * The client renders the appropriate UI and submits the result via addToolOutput.
 */
export const UI_TOOLS = {
  pick_date: tool({
    description:
      "Muestra un selector de fecha interactivo al usuario. ÚSALA DIRECTAMENTE sin preguntar cuando necesites una fecha específica (inicio de incapacidad, fecha de procedimiento, etc.). No pidas la fecha por texto; invoca esta herramienta de inmediato.",
    inputSchema: z.object({
      label: z
        .string()
        .describe(
          "Etiqueta descriptiva para el selector, ej: 'Fecha de inicio de incapacidad'"
        ),
      defaultValue: z
        .string()
        .nullable()
        .describe("Fecha por defecto en formato YYYY-MM-DD, o null"),
    }),
  }),
  pick_practitioner: tool({
    description:
      "Muestra un selector de profesional de salud al usuario. ÚSALA DIRECTAMENTE sin preguntar cuando necesites el ID de un profesional (prescriptor, responsable de atención, etc.). No pidas el nombre por texto; invoca esta herramienta de inmediato.",
    inputSchema: z.object({
      label: z
        .string()
        .describe("Etiqueta descriptiva, ej: 'Profesional prescriptor'"),
    }),
  }),
  pick_encounter: tool({
    description:
      "Muestra un selector de atención clínica al usuario. ÚSALA DIRECTAMENTE sin preguntar cuando necesites el ID de una atención específica. No pidas el ID por texto; invoca esta herramienta de inmediato.",
    inputSchema: z.object({
      label: z
        .string()
        .describe("Etiqueta descriptiva, ej: 'Atención a la que vincular'"),
    }),
  }),
} as const;

export type UITools = typeof UI_TOOLS;

export function createMedicalAgent(
  db: Db,
  options: MedicalAgentOptions = {}
): MedicalAgentConfig {
  const tools = createMedicalTools(db, options);
  const systemPrompt = options.instructions ?? SYSTEM_PROMPT;
  const agent = new ToolLoopAgent({
    id: "ibt-his-medical-agent",
    instructions: systemPrompt,
    model: fireworks("accounts/fireworks/routers/kimi-k2p6-turbo"),
    stopWhen: stepCountIs(10),
    tools,
    onFinish: ({ finishReason, steps, totalUsage }) => {
      console.info("[ai-chat] agent finished", {
        finishReason,
        steps: steps.length,
        totalUsage,
      });
    },
    onStepFinish: ({ finishReason, stepNumber, toolCalls, toolResults }) => {
      console.info("[ai-chat] agent step finished", {
        finishReason,
        stepNumber,
        toolCalls: toolCalls.map((call) => call.toolName),
        toolResults: toolResults.length,
      });
    },
  });

  return { agent, tools, systemPrompt };
}
