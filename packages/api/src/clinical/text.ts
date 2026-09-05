/**
 * Utilidades de texto para los avisos clínicos.
 *
 * Existen porque el mismo defecto apareció cuatro veces al recorrer el sistema:
 * un aviso que repite la misma línea una vez por cada fila que la origina.
 * «Gentamicina» nueve veces porque hay nueve recetas activas; «Penicilinas» dos
 * veces porque alguien registró la alergia dos veces; «Ibuprofeno» e
 * «IBUPROFENO» como si fueran dos fármacos.
 *
 * Ninguna de esas repeticiones informa de nada: alargan el aviso, que es la
 * forma más segura de que deje de leerse. Y un aviso que se deja de leer es el
 * problema que estas comprobaciones vinieron a resolver.
 *
 * Están aquí y no en cada módulo para que las dos comprobaciones —alergia e
 * interacción— no vuelvan a divergir en cómo cuentan lo mismo.
 *
 * Lógica pura, sin base de datos.
 */

const DIACRITICS = /\p{Diacritic}/gu;

/**
 * Forma canónica de un texto para compararlo.
 *
 * Sin acentos ni mayúsculas: el catálogo devuelve «IBUPROFENO» y quien escribe
 * a mano pone «Ibuprofeno». Distinguirlos por la caja los presentaría como dos
 * fármacos, y son el mismo.
 */
export function normalizeForComparison(value: string): string {
  return value.normalize("NFD").replace(DIACRITICS, "").trim().toUpperCase();
}

/**
 * Deja un elemento por clave, conservando el primero.
 *
 * Se conserva el primero y no el último porque el primero es el que el sistema
 * vio antes: si dos filas dicen lo mismo con distinta ortografía, la que se
 * muestra es la que llegó, no la que la repitió.
 */
export function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];

  for (const item of items) {
    const itemKey = key(item);
    if (seen.has(itemKey)) {
      continue;
    }
    seen.add(itemKey);
    unique.push(item);
  }

  return unique;
}
