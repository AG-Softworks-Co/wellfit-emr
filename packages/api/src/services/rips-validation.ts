import { ripsReferenceEntry } from "@ibt-his-platform/db/schema/rips-reference";
import { ORPCError } from "@orpc/server";
import { and, eq } from "drizzle-orm";
import type { Db } from "../context";

export interface RipsValidationResult {
  code: string;
  description: string | null;
  enabled: boolean;
  extraData: Record<string, string> | null;
  name: string;
}

export async function validateRipsCode(
  db: Db,
  tableName: string,
  code: string,
  options: { requireEnabled?: boolean } = {}
): Promise<RipsValidationResult> {
  const [entry] = await db
    .select({
      code: ripsReferenceEntry.code,
      name: ripsReferenceEntry.name,
      description: ripsReferenceEntry.description,
      enabled: ripsReferenceEntry.enabled,
      extraData: ripsReferenceEntry.extraData,
    })
    .from(ripsReferenceEntry)
    .where(
      and(
        eq(ripsReferenceEntry.tableName, tableName),
        eq(ripsReferenceEntry.code, code)
      )
    )
    .limit(1);

  /*
   * Un codigo mal escrito es un error del usuario, no una averia: si se lanza
   * un `Error` pelado, oRPC lo convierte en 500 «Internal server error» y quien
   * escribe el diagnostico no llega a enterarse de que el problema era el
   * codigo. Con `BAD_REQUEST` el mensaje llega intacto a la pantalla.
   */
  if (!entry) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Código RIPS inválido: «${code}» no existe en el catálogo ${tableName} de SISPRO.`,
    });
  }

  if (options.requireEnabled && !entry.enabled) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Código RIPS deshabilitado: «${code}» existe en el catálogo ${tableName} pero SISPRO lo tiene inhabilitado.`,
    });
  }

  return entry;
}

export async function resolveRipsName(
  db: Db,
  tableName: string,
  code: string
): Promise<string | null> {
  const [entry] = await db
    .select({ name: ripsReferenceEntry.name })
    .from(ripsReferenceEntry)
    .where(
      and(
        eq(ripsReferenceEntry.tableName, tableName),
        eq(ripsReferenceEntry.code, code)
      )
    )
    .limit(1);

  return entry?.name ?? null;
}

export const RIPS_TABLE_NAMES = {
  causaExterna: "RIPSCausaExternaVersion2",
  cie10: "CIE10",
  coberturaPlan: "CoberturaPlan",
  conceptoRecaudo: "ConceptoRecaudo",
  condicionDestino: "CondicionyDestinoUsuarioEgreso",
  cups: "CUPSRips",
  /**
   * EAPB (entidad responsable de pago). SISPRO la publica como
   * «CodigoEAPByNit», no como «EntidadResponsablePago»: ese nombre nunca
   * existio en el feed, por eso la tabla quedaba vacia y nadie la consultaba.
   * Trae codigo EAPB, razon social y NIT.
   */
  eapb: "CodigoEAPByNit",
  finalidadConsulta: "RIPSFinalidadConsultaVersion2",
  grupoServicios: "GrupoServicios",
  modalidadAtencion: "ModalidadAtencion",
  modalidadPago: "modalidadPago",
  municipio: "Municipio",
  pais: "Pais",
  servicios: "Servicios",
  sexo: "Sexo",
  tipoDiagnosticoPrincipal: "RIPSTipoDiagnosticoPrincipalVersion2",
  tipoIdPisis: "TipoIdPISIS",
  tipoMedicamentoPos: "TipoMedicamentoPOSVersion2",
  tipoOtrosServicios: "TipoOtrosServicios",
  tipoUsuario: "RIPSTipoUsuarioVersion2",
  umm: "UMM",
  upr: "UPR",
  viaIngreso: "ViaIngresoUsuario",
  zona: "ZonaVersion2",
} as const;
