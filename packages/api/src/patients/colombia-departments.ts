/**
 * Departamentos de Colombia según la División Político-Administrativa (DIVIPOLA)
 * del DANE.
 *
 * **Por qué está aquí y no en un catálogo sincronizado:** el feed SISPRO publica
 * la tabla `Municipio` con el código del departamento en `extra_data.Extra_I`,
 * pero **no publica el nombre del departamento** ni una tabla `Departamento`.
 * Sin este mapa, el selector geográfico solo podría mostrar «05» en vez de
 * «Antioquia».
 *
 * Es dato de referencia oficial y estable, no dato simulado: los 33 códigos
 * DIVIPOLA no cambian salvo reforma constitucional. Si SISPRO llegara a
 * publicar la tabla, este archivo debe reemplazarse por la sincronización.
 */
export const COLOMBIA_DEPARTMENTS: Readonly<Record<string, string>> = {
  "05": "Antioquia",
  "08": "Atlántico",
  "11": "Bogotá, D.C.",
  "13": "Bolívar",
  "15": "Boyacá",
  "17": "Caldas",
  "18": "Caquetá",
  "19": "Cauca",
  "20": "Cesar",
  "23": "Córdoba",
  "25": "Cundinamarca",
  "27": "Chocó",
  "41": "Huila",
  "44": "La Guajira",
  "47": "Magdalena",
  "50": "Meta",
  "52": "Nariño",
  "54": "Norte de Santander",
  "63": "Quindío",
  "66": "Risaralda",
  "68": "Santander",
  "70": "Sucre",
  "73": "Tolima",
  "76": "Valle del Cauca",
  "81": "Arauca",
  "85": "Casanare",
  "86": "Putumayo",
  "88": "Archipiélago de San Andrés, Providencia y Santa Catalina",
  "91": "Amazonas",
  "94": "Guainía",
  "95": "Guaviare",
  "97": "Vaupés",
  "99": "Vichada",
};

/** Código DANE del país usado por el catálogo SISPRO `Pais`. */
export const COLOMBIA_COUNTRY_CODE = "170";

export function departmentName(code: string): string {
  return COLOMBIA_DEPARTMENTS[code] ?? code;
}

/** Los dos primeros dígitos del código DANE de municipio son su departamento. */
export function departmentCodeFromMunicipality(
  municipalityCode: string
): string {
  return municipalityCode.slice(0, 2);
}
