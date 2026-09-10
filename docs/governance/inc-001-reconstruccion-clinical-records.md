# INC-001 · Lista cerrada de transformaciones para reconstruir `clinical-records.ts`

**Fecha:** 2026-09-10 · **Estado:** lista congelada antes de aplicar

Este documento se escribe **antes** de tocar el fichero, según el paso 3 del
protocolo INC-001. Se aplican exactamente estas transformaciones y ninguna más.
Si al reconstruir aparece algo que no está en esta lista, **la reconstrucción se
detiene y se escala**: sería señal de que se está recordando en lugar de
transformar.

## Base de partida

`git show HEAD:packages/api/src/routers/clinical-records.ts` — 1.163 líneas, la
versión anterior al bloque de localización peruana. Es la única base disponible:
la búsqueda de copia se agotó en índice de git, blobs sueltos, stash, historial
local del editor (856 entradas), artefactos de compilación, temporales de editor
y **las 64 referencias de los dos remotos**. Ninguna contiene la versión perdida,
porque nunca se commiteó.

## De dónde sale cada transformación

Ninguna sale de la memoria. Cada una tiene una fuente comprobable **hoy** en el
repositorio:

| Fuente | Qué fija |
|---|---|
| `packages/db/src/schema/clinical.ts` | Los nombres reales de columna tras las migraciones 0029-0038 |
| `packages/api/src/routers/clinical-records.test.ts` | Las formas exactas de entrada y salida de la API (25 pruebas) |
| `packages/api/src/e2e/observaciones.e2e.ts` y `peru-catalogs.e2e.ts` | Las rutas RPC y los mensajes de rechazo esperados |
| `packages/api/src/routers/medication-orders.ts` y `patients.ts` | El patrón exacto de `validatePeruCode` / `PERU_CATALOG_CODES` en routers hermanos |
| `packages/api/src/master-data/clinical-vocabularies.ts` | Las firmas de `checkObservationUnit`, `resolveObservationUnit`, `checkObservationScaleValue` |

Además, las líneas 1-253 de la versión perdida quedaron citadas literalmente en
la transcripción de la sesión y se restituyen tal cual, no reescritas.

## Las transformaciones

### T1 · Importaciones — el módulo colombiano ya no existe

| Antes (HEAD) | Después |
|---|---|
| `import { RIPS_TABLE_NAMES, validateRipsCode } from "../services/rips-validation";` | `import { PERU_CATALOG_CODES, validatePeruCode } from "../services/peru-catalog-validation";` |
| `import { loadAllergenGroups } from "./rips-reference";` | `import { loadAllergenGroups } from "../clinical/atc-allergen-groups";` |
| — | `import { canonicalVocabularyCode, checkObservationScaleValue, checkObservationUnit, isKnownDiagnosisCertainty, listDiagnosisCertainties, resolveObservationUnit } from "../master-data/clinical-vocabularies";` |

`../services/rips-validation` y `./rips-reference` **no existen** en el árbol
actual: fueron eliminados por la 0028. Es la prueba de que la versión de HEAD no
es la que corría.

### T2 · Renombrados de columna (migraciones 0029 y 0033)

| Antes | Después | Migración |
|---|---|---|
| `cupsCode` | `procedureCode` | 0029 |
| `ripsReferenceName` | `catalogReferenceName` | 0029 |
| `diagnosisType` | `diagnosisCertainty` | 0033 |
| `certainty` | **se retira** (vive en `legacy_diagnosis_certainty`) | 0033 |

Verificable contra `PRAGMA table_info(diagnosis)` y `table_info(procedure_record)`
en `local.db`: las columnas viejas no existen y las nuevas sí.

### T3 · Validación de código contra padrón peruano

Tres sitios (crear diagnóstico, crear procedimiento, actualizar procedimiento) y
uno más al actualizar diagnóstico:

```
validateRipsCode(db, RIPS_TABLE_NAMES.cie10, code, { requireEnabled: true })
  → validatePeruCode(db, PERU_CATALOG_CODES.cie10, code, { requireEnabled: true })

validateRipsCode(db, RIPS_TABLE_NAMES.cups, code, { requireEnabled: true })
  → validatePeruCode(db, PERU_CATALOG_CODES.cpms, code, { requireEnabled: true })
```

Y la validación de certeza deja de ir contra una tabla RIPS:

```
validateRipsCode(db, RIPS_TABLE_NAMES.tipoDiagnosticoPrincipal, input.diagnosisType)
  → if (!isKnownDiagnosisCertainty(input.diagnosisCertainty)) throw ORPCError BAD_REQUEST
```

El mensaje exacto lo fija la prueba E2E `peru-catalogs.e2e.ts`, que espera
«Certeza diagnóstica inválida: «01». Las declaradas son PRESUNTIVO, DEFINITIVO,
REPETIDO.»

### T4 · Coherencia de la observación (bloque del núcleo clínico)

Función nueva `coherentObservationValues(input)` llamada al principio del
manejador de `createObservation`, que:

1. Rechaza con `BAD_REQUEST` si `checkObservationUnit(tipo, unidad)` devuelve
   problema.
2. Rechaza con `BAD_REQUEST` si `checkObservationScaleValue(tipo, valor)` lo
   devuelve.
3. Devuelve `{ observationType: canonicalVocabularyCode(tipo), valueUnit: resolveObservationUnit(tipo, unidad) }`,
   que se esparcen sobre `input` en el `insert`.

Los mensajes exactos los fijan las cuatro pruebas de `clinical-records.test.ts`
y las seis de `observaciones.e2e.ts`.

### T5 · Marcado permanente

Cabecera del fichero declarando la reconstrucción, su fecha, su motivo y su
alcance.

## Lo que NO se toca

Todo lo demás del fichero —alergias, interconsultas, historial de revisiones,
cadena de hash, alcances, permisos, paginación— se conserva **byte a byte** como
está en HEAD. No hubo cambios ahí en ninguno de los bloques.

## Verificación exigida antes de dar por buena la reconstrucción

1. `bunx tsc --noEmit` sobre `packages/api` — sin errores.
2. `clinical-records.test.ts` — 25 pruebas.
3. Batería unitaria completa — 1.279 pruebas de API + 17 de web.
4. Suite E2E de extremo a extremo.
5. Invariantes de dominio.
6. Comprobación SQL de que los datos siguen intactos.

## Riesgo residual declarado

Bajo pero **no nulo**. Las pruebas cubren bien este fichero, pero cubren lo que
alguien anticipó. Una diferencia de comportamiento en una ruta no cubierta no la
detectaría ninguna de las seis comprobaciones de arriba.

Por eso este documento existe y por eso el fichero queda marcado: para que la
revisión humana del paso 4 sepa exactamente qué mirar.
