import { ATC_GROUP_LABELS } from "@ibt-his-platform/api/clinical/atc-allergen-groups";

/**
 * Como se lee una alergia en pantalla.
 *
 * Lo que se guarda es un subgrupo ATC —`J01C`— porque es lo unico que el
 * sistema puede comparar con el ATC del medicamento al prescribir. Pero `J01C`
 * no le dice nada a nadie: la pantalla muestra «Penicilinas».
 *
 * La tabla de nombres se importa del paquete de API en vez de copiarse aqui.
 * Dos copias derivarian, y la pantalla acabaria llamando a un grupo de una
 * manera y el aviso de otra.
 */

/** `true` si la alergia esta codificada y por tanto se coteja al prescribir. */
export function isAllergyVerifiable(codeSystem: string): boolean {
  return codeSystem.trim().toUpperCase() === "ATC";
}

/**
 * `true` si el alergeno no es un medicamento: latex, acaros, mariscos.
 *
 * Se distingue de «sin codificar» porque no es lo mismo y tratarlas igual hace
 * dano: una alergia a los acaros esta **bien clasificada**, y pedir que se
 * recodifique un dato correcto entrena a ignorar el aviso — que es justo lo que
 * estas comprobaciones existen para evitar. Lo que si comparten es que ninguna
 * de las dos frena una receta; la diferencia es que en esta no hay nada que
 * arreglar.
 */
export function isNonDrugAllergen(codeSystem: string): boolean {
  return codeSystem.trim().toUpperCase() === "NO-FARMACOLOGICO";
}

/**
 * Nombre del alergeno.
 *
 * Un grupo codificado sin nombre declarado se muestra por su codigo: es
 * preferible a inventarle uno, porque el codigo al menos se puede consultar.
 */
export function allergenLabel(allergy: {
  codeSystem: string;
  substanceCode: string;
}): string {
  if (!isAllergyVerifiable(allergy.codeSystem)) {
    return allergy.substanceCode;
  }
  const code = allergy.substanceCode.trim().toUpperCase();
  return ATC_GROUP_LABELS[code] ?? code;
}
