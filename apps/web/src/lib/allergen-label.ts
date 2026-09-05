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
