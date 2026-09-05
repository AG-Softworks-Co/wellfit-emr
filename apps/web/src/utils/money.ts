/**
 * Formato de dinero del sistema: soles peruanos.
 *
 * La facturación mostraba los importes como `$30000` — símbolo de dólar o peso,
 * sin separadores ni decimales. En un HIS peruano eso no es solo feo: `$30000`
 * y `S/ 30 000,00` se leen como cantidades distintas, y quien revisa una
 * factura necesita saber en qué moneda está mirando.
 *
 * Los importes de facturación se guardan como cadena decimal («30000.00») para
 * no arrastrar errores de coma flotante; los de farmacia, en céntimos enteros.
 * Hay una función para cada representación y ninguna convierte a la otra por su
 * cuenta.
 */

const FORMATTER = new Intl.NumberFormat("es-PE", {
  currency: "PEN",
  minimumFractionDigits: 2,
  style: "currency",
});

/** Importe guardado como cadena decimal («30000.00»). */
export function formatSoles(value: string | number): string {
  const amount = typeof value === "number" ? value : Number.parseFloat(value);
  if (Number.isNaN(amount)) {
    // Un importe ilegible se muestra tal cual: inventar «S/ 0,00» diria que el
    // cobro es de cero, que es una afirmacion distinta de «no se pudo leer».
    return String(value);
  }
  return FORMATTER.format(amount);
}

/** Importe guardado en céntimos enteros. */
export function formatSolesFromCents(cents: number): string {
  return FORMATTER.format(cents / 100);
}
