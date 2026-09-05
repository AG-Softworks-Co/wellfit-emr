/**
 * Catálogo de dosis diarias máximas.
 *
 * **Por qué el vocabulario aquí no es el de la alergia.** La alergia se coteja
 * por grupo ATC de cuarto nivel porque quien reacciona a una penicilina
 * reacciona a la familia. La dosis máxima no se comporta así: dentro de `J01C`
 * conviven amoxicilina, que se mide en gramos al día, y bencilpenicilina, que se
 * mide en millones de unidades internacionales. Un techo de grupo sería
 * simultáneamente absurdo para una y peligroso para la otra. Por eso aquí se
 * codifica por **ATC de quinto nivel** —la sustancia— y no por familia.
 *
 * **Lo que este catálogo no es.** No es un vademécum. Son sustancias con un
 * techo diario de adulto de amplio consenso, declaradas para que el mecanismo
 * exista. Cada entrada lleva `reviewedBy` en `null`: mientras siga así, la
 * entrada está **propuesta**, no validada. Es la misma brecha que el catálogo de
 * interacciones (`GAP-PHARM-002`) y se cierra con la misma firma.
 *
 * **Lo que se deja fuera a propósito, y por qué importa.** Hay fármacos de uso
 * corriente que **no tienen techo diario fijo**, y meterlos con un número
 * inventado sería peor que no tenerlos:
 *
 * - **Warfarina** — la dosis la fija el INR, no una tabla. Un techo la
 *   convertiría en un aviso que estorba en cada ajuste.
 * - **Morfina y opioides en dolor oncológico** — la titulación no tiene techo
 *   superior; el límite lo pone la tolerancia del paciente.
 * - **Prednisona y corticoides sistémicos** — la pauta depende de la indicación,
 *   de 5 mg de mantenimiento a bolos de gramo.
 *
 * Ninguno está en `COVERED_SUBSTANCES`, así que prescribirlos devuelve **«no se
 * comprobó»**, que es la verdad, y no «está bien», que sería una afirmación que
 * nadie ha hecho.
 *
 * **Alcance declarado: adulto.** Todos los techos son de adulto con función
 * renal y hepática conservadas. La dosificación pediátrica va por peso y la
 * insuficiencia renal obliga a ajustar; ninguna de las dos cosas se resuelve con
 * este catálogo, y ambas se declaran no comprobables en [[max-dose-check]] en
 * vez de compararse contra un número que no les corresponde.
 */

/** Unidades en las que se expresa un techo. No se convierte entre familias. */
export type DoseUnit = "mg" | "UI" | "mL";

export interface MaxDailyDose {
  /** Código ATC de quinto nivel: la sustancia, no la familia. */
  readonly atcCode: string;
  /** Techo diario para adulto. */
  readonly maxDailyDose: number;
  /** Matiz que el prescriptor necesita para leer el número. */
  readonly note: string;
  /** Profesional que lo validó, o `null` mientras esté propuesto. */
  readonly reviewedBy: string | null;
  /** De dónde sale la afirmación. */
  readonly source: string;
  /** Nombre con el que se nombra en el aviso. */
  readonly substance: string;
  readonly unit: DoseUnit;
}

const PROPOSED = {
  reviewedBy: null,
  source: "Consenso amplio de ficha técnica. Pendiente de aval farmacéutico.",
} as const;

/**
 * Los techos declarados.
 *
 * Ordenados por código para que añadir uno sea una línea y no una búsqueda.
 */
export const MAX_DAILY_DOSES: readonly MaxDailyDose[] = [
  {
    ...PROPOSED,
    atcCode: "A10BA02",
    maxDailyDose: 2550,
    note: "Liberación inmediata. Contraindicada con filtrado glomerular bajo.",
    substance: "Metformina",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "C03CA01",
    maxDailyDose: 600,
    note: "Techo alto de insuficiencia cardiaca o renal; la pauta habitual es muy inferior.",
    substance: "Furosemida",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "C07AB07",
    maxDailyDose: 20,
    note: "Adulto.",
    substance: "Bisoprolol",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "C09AA02",
    maxDailyDose: 40,
    note: "Adulto, repartido en una o dos tomas.",
    substance: "Enalapril",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "C09CA01",
    maxDailyDose: 100,
    note: "Adulto.",
    substance: "Losartán",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "C10AA05",
    maxDailyDose: 80,
    note: "Adulto.",
    substance: "Atorvastatina",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "J01CA04",
    maxDailyDose: 6000,
    note: "Techo de pauta a dosis alta; la pauta corriente es de 1.500 a 3.000 mg.",
    substance: "Amoxicilina",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "J01MA02",
    maxDailyDose: 1500,
    note: "Vía oral en adulto.",
    substance: "Ciprofloxacino",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "M01AE01",
    maxDailyDose: 3200,
    note: "Techo de prescripción; sin receta el techo es 1.200 mg.",
    substance: "Ibuprofeno",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "M01AE02",
    maxDailyDose: 1500,
    note: "Adulto. Reducir en tratamiento prolongado.",
    substance: "Naproxeno",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "N02AX02",
    maxDailyDose: 400,
    note: "Adulto. Menos en mayores de 75 años.",
    substance: "Tramadol",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "N02BE01",
    maxDailyDose: 4000,
    note: "Adulto sin hepatopatía ni bajo peso. Con cualquiera de las dos, 3.000 mg.",
    substance: "Paracetamol",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "N03AX16",
    maxDailyDose: 600,
    note: "Adulto con función renal conservada.",
    substance: "Pregabalina",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "N05BA01",
    maxDailyDose: 40,
    note: "Adulto. Muy inferior en ancianos.",
    substance: "Diazepam",
    unit: "mg",
  },
  {
    ...PROPOSED,
    atcCode: "N06AB03",
    maxDailyDose: 80,
    note: "Adulto.",
    substance: "Fluoxetina",
    unit: "mg",
  },
];

/**
 * Sustancias sobre las que este catálogo afirma algo.
 *
 * Se deriva de las entradas en vez de declararse aparte —al revés que en el
 * catálogo de interacciones, donde cobertura y parejas son cosas distintas—
 * porque aquí coinciden por definición: una sustancia con techo declarado está
 * cubierta y una sin techo no lo está. Declararlo dos veces solo crearía la
 * posibilidad de que ambas listas se contradijeran.
 */
export const COVERED_SUBSTANCES: ReadonlySet<string> = new Set(
  MAX_DAILY_DOSES.map((entry) => entry.atcCode)
);

/** El techo de una sustancia, o `null` si el catálogo no la cubre. */
export function findMaxDailyDose(
  atcCode: string | null | undefined
): MaxDailyDose | null {
  if (!atcCode) {
    return null;
  }
  const code = atcCode.trim().toUpperCase();
  return MAX_DAILY_DOSES.find((entry) => entry.atcCode === code) ?? null;
}
