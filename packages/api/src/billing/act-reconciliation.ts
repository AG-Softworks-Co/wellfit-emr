/**
 * Conciliacion entre lo registrado y lo facturado (R—06).
 *
 * «La facturacion se deriva del acto clinico». La pantalla ya permitia elegir
 * el acto de origen, pero el servidor no comprobaba nada: `service_id` se
 * guardaba tal como llegaba. Una linea de factura podia apuntar a un
 * procedimiento de otro episodio, a uno inexistente, o llevar un codigo que no
 * era el del acto — y nada lo señalaba.
 *
 * El resultado practico de esa laxitud es doble y silencioso: la factura puede
 * afirmar un acto que no esta en la historia, y la historia puede contener un
 * acto que nadie facturo. Lo primero es un cobro sin respaldo; lo segundo,
 * dinero que la institucion pierde sin enterarse.
 *
 * Aqui se distinguen dos cosas que no deben tratarse igual:
 *
 * - **Vinculo invalido**: apunta a algo que no existe o cuyo codigo no coincide.
 *   Eso se rechaza al escribir, porque es afirmar algo falso.
 * - **Ausencia de vinculo**: la linea no declara acto de origen. No se rechaza
 *   —hay cobros legitimos sin acto clinico, como una estancia o un insumo— pero
 *   se reporta. Obligar a poner uno empujaria a colgar la linea del acto que
 *   estuviera a mano, que es peor que no tener vinculo.
 *
 * Logica pura, sin base de datos.
 */

export const BILLING_SERVICE_TYPES = [
  "consulta",
  "procedimiento",
  "medicamento",
  "otro_servicio",
] as const;

export type BillingServiceType = (typeof BILLING_SERVICE_TYPES)[number];

/** Acto clinico registrado en el episodio, susceptible de facturarse. */
export interface ClinicalAct {
  code: string;
  description: string;
  id: string;
  serviceType: BillingServiceType;
}

export interface BilledItem {
  id: string;
  quantity: number;
  serviceCode: string;
  serviceId: string | null;
  serviceType: BillingServiceType;
}

export interface LinkError {
  code: "ACT_NOT_IN_ENCOUNTER" | "CODE_MISMATCH" | "TYPE_MISMATCH";
  message: string;
}

/**
 * Valida el vinculo de una linea con su acto, antes de escribirla.
 *
 * Solo se aplica cuando la linea declara un acto. El codigo debe coincidir con
 * el del acto: si se dejara divergir, la linea diria una cosa y el acto otra, y
 * al conciliar no habria forma de saber cual de los dos es el bueno.
 */
export function validateActLink(
  item: Pick<BilledItem, "serviceCode" | "serviceId" | "serviceType">,
  acts: ClinicalAct[]
): LinkError | null {
  if (!item.serviceId) {
    return null;
  }

  const act = acts.find((candidate) => candidate.id === item.serviceId);
  if (!act) {
    return {
      code: "ACT_NOT_IN_ENCOUNTER",
      message:
        "El acto clínico referido no pertenece a este episodio. Una línea de factura no puede respaldarse en un acto de otra atención.",
    };
  }

  if (act.serviceType !== item.serviceType) {
    return {
      code: "TYPE_MISMATCH",
      message: `El acto es de tipo «${act.serviceType}» y la línea se registró como «${item.serviceType}».`,
    };
  }

  if (act.code !== item.serviceCode) {
    return {
      code: "CODE_MISMATCH",
      message: `El código de la línea (${item.serviceCode}) no es el del acto que la respalda (${act.code}).`,
    };
  }

  return null;
}

export interface UnbilledAct {
  act: ClinicalAct;
  message: string;
}

export interface UnbackedItem {
  itemId: string;
  message: string;
  serviceCode: string;
}

export interface DuplicateBilling {
  act: ClinicalAct;
  itemIds: string[];
  message: string;
}

export interface ReconciliationReport {
  /** Facturado dos veces sobre el mismo acto. */
  duplicates: DuplicateBilling[];
  /** Todo cuadra: nada registrado sin facturar, nada facturado sin respaldo. */
  isClean: boolean;
  /** Lineas sin acto de origen declarado. */
  unbackedItems: UnbackedItem[];
  /** Actos registrados que ninguna linea reclama. */
  unbilledActs: UnbilledAct[];
}

const TYPE_LABELS: Record<BillingServiceType, string> = {
  consulta: "Consulta",
  medicamento: "Medicamento",
  otro_servicio: "Otro servicio",
  procedimiento: "Procedimiento",
};

/**
 * Compara los actos del episodio con sus lineas de factura.
 *
 * Se compara por `serviceId` y no por codigo: dos procedimientos iguales
 * realizados el mismo dia son dos actos y deben facturarse dos veces, cosa que
 * agrupar por codigo haria invisible.
 */
export function reconcile(
  acts: ClinicalAct[],
  items: BilledItem[]
): ReconciliationReport {
  const byAct = new Map<string, string[]>();
  const unbackedItems: UnbackedItem[] = [];

  for (const item of items) {
    if (item.serviceId) {
      const existing = byAct.get(item.serviceId) ?? [];
      existing.push(item.id);
      byAct.set(item.serviceId, existing);
    } else {
      unbackedItems.push({
        itemId: item.id,
        message: `«${item.serviceCode}» no declara el acto clínico que la respalda.`,
        serviceCode: item.serviceCode,
      });
    }
  }

  const unbilledActs: UnbilledAct[] = [];
  const duplicates: DuplicateBilling[] = [];

  for (const act of acts) {
    const linked = byAct.get(act.id) ?? [];
    if (linked.length === 0) {
      unbilledActs.push({
        act,
        message: `${TYPE_LABELS[act.serviceType]} «${act.code}» está registrado y no se ha facturado.`,
      });
    } else if (linked.length > 1) {
      duplicates.push({
        act,
        itemIds: linked,
        message: `${TYPE_LABELS[act.serviceType]} «${act.code}» tiene ${linked.length} líneas de factura.`,
      });
    }
  }

  return {
    duplicates,
    isClean:
      unbilledActs.length === 0 &&
      unbackedItems.length === 0 &&
      duplicates.length === 0,
    unbilledActs,
    unbackedItems,
  };
}

/** Resumen legible del estado de la conciliacion. */
export function describeReconciliation(report: ReconciliationReport): string {
  if (report.isClean) {
    return "Cada acto registrado tiene su línea y cada línea su acto.";
  }

  const partes: string[] = [];
  if (report.unbilledActs.length > 0) {
    partes.push(
      `${report.unbilledActs.length} acto${report.unbilledActs.length === 1 ? "" : "s"} sin facturar`
    );
  }
  if (report.unbackedItems.length > 0) {
    partes.push(
      `${report.unbackedItems.length} línea${report.unbackedItems.length === 1 ? "" : "s"} sin acto`
    );
  }
  if (report.duplicates.length > 0) {
    partes.push(
      `${report.duplicates.length} acto${report.duplicates.length === 1 ? "" : "s"} facturado${report.duplicates.length === 1 ? "" : "s"} más de una vez`
    );
  }
  return partes.join(", ");
}
