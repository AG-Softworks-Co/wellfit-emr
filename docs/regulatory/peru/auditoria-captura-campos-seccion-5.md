# Auditoría §5 — Campos que hay que capturar YA en la atención

> Punto 2 del orden de ejecución. **Informe, no implementación**: la
> especificación pide auditar antes de tocar, y varios hallazgos cambian el orden
> del plan.
> Fecha: 2026-09-08. Base auditada: `local.db`, 29 episodios.

## Resumen

De los 14 campos de §5, **6 están completos**, **4 están a medias** (existe la
columna pero con vocabulario ajeno o sin validar), y **4 faltan**. Tres de los
faltantes ya estaban previstos en el orden acordado. **Uno no lo estaba** y es el
que más urge, porque afecta a la UI clínica que ya usan los usuarios.

## Tabla de veredictos

| §5 | Campo | Veredicto | Dónde vive |
| --- | --- | --- | --- |
| Episodio | Código RENIPRESS del establecimiento | **A MEDIAS** | `site.site_code` = `HGK`/`PKL`, códigos internos, no RENIPRESS (D-4, previsto) |
| Episodio | Servicio / UPSS donde ocurre | **A MEDIAS** | `encounter.service_unit_id` poblado en 29/29, pero `service_unit.service_code` son etiquetas locales (`CON-EXT`, `URG-24H`), no códigos UPSS de la RM 546-2011 |
| Episodio | Modalidad (ambulatoria/hospitalaria/emergencia) | **ROTO** | ver hallazgo H-1 |
| Episodio | Inicio y fin con precisión de minutos | **CUMPLE** | `started_at` / `ended_at`, epoch ms |
| Episodio | Condición de egreso y destino | **A MEDIAS** | `condicion_destino_code` validado contra la tabla **colombiana** `CondicionyDestinoUsuarioEgreso` (D-3) |
| Episodio | Financiador (IAFAS) y tipo de cobertura | **A MEDIAS** | D-1 hecho: `encounter.coverage_id` + historial. Pero `payer.code` son siglas (`SIS`, `ESSALUD`, `EPS`), **no códigos de registro IAFAS de SUSALUD** |
| Paciente | Tipo y número de documento | **CUMPLE** | DNI/CE/PAS/CPP canónicos |
| Paciente | Fecha de nacimiento, sexo, UBIGEO | **CUMPLE** | sexo M/F/I peruano; UBIGEO en `municipality_code` |
| Profesional | Identificador REFEPS | **FALTA** | seam previsto (PARTE 3) |
| Profesional | Número de colegiatura | **CUMPLE** | `professional_college` + `professional_registry_number` (CMP/CEP/…) |
| Profesional | Rol en el episodio | **A MEDIAS** | ver hallazgo H-2 |
| Profesional | **Turno programado** (RS 050-2023) | **FALTA** | ver hallazgo H-3 |
| Clínicos | CIE-10 con tipo y orden | **CUMPLE** | `diagnosis_certainty` + `rank` (D-2 lo exige al cerrar). Antes se citaban tres columnas: `diagnosis_type` y `certainty` eran el mismo eje duplicado y la 0033 las unificó — ver `legacy_diagnosis_certainty` |
| Clínicos | Procedimientos CPT | **A MEDIAS** | `cups_code` sin `code_system` explícito (C-3, previsto) |
| Clínicos | DCI + SISMED + cantidad + lote | **A MEDIAS** | DCI ✔ (`generic_name` + `atc_code`), cantidad ✔, lote ✔, **SISMED falta** (punto 3, previsto) |

---

## Hallazgos que no estaban en la lista previa

### H-1 · La modalidad se escribe en dos vocabularios, y una de las dos puertas no valida

Es el hallazgo más serio y **no estaba previsto**.

`encounter.care_modality` contiene hoy dos vocabularios a la vez:

| valor | episodios |
| --- | --- |
| `01` | 26 |
| `intramural` | 3 |

Hay **dos caminos** que escriben esa columna y solo uno comprueba:

- `encounters.create` valida contra la tabla de referencia (`validateRipsCode`,
  `requireEnabled: true`). Solo admite `01`…`09`.
- `scheduling.startEncounter` —el que usa el diálogo «Iniciar atención» de la
  agenda— **inserta sin validar**, con un valor por defecto que esa tabla no
  contiene.

Y la UI lo tapa: `CARE_MODALITY_LABELS` tiene entradas para los dos vocabularios,
así que `01` e `intramural` se pintan los dos como «Intramural». El desplegable
del diálogo se construye desde ese mismo mapa, de modo que **ofrece «Intramural»
dos veces** y el usuario no puede distinguirlas.

Por qué importa más allá de la estética: al reportar, un episodio con
`intramural` no cruza con ninguna tabla de códigos. Se cae en el exportador, en
la fecha de corte, sobre atenciones que ya pasaron y ya no se pueden corregir sin
tocar historia. Es exactamente la clase de dato que §5 dice que no se recupera.

Y hay un segundo problema debajo: **la tabla de modalidades es colombiana**
(«Extramural jornada de salud», «Telemedicina telexperticia» — Resolución
2275/2023). §5 pide ambulatoria / hospitalaria / emergencia. Los dos vocabularios
que hoy conviven son ajenos a Perú, no solo entre sí.

### H-2 · El rol del profesional no tiene vocabulario

`encounter_participant.participant_role` es una cadena libre. Las 29 filas
existentes dicen `primary`. La UI conoce seis etiquetas
(`primary`, `resident`, `consultant`, `nurse`, `anesthesiologist`, `assistant`),
pero nada obliga a usarlas y nada las mapea a lo que pide §5: **tratante,
interconsultante, responsable**.

«Responsable» es el que falta de verdad, y no es un sinónimo de tratante: en un
episodio con varios profesionales, responsable es quien firma. Sin él, un reporte
tiene que adivinar a quién atribuir la atención.

### H-3 · El turno programado no existe en el episodio

La RS 050-2023 lo exige, y la infraestructura para saberlo **ya está**:
`availability_schedule` es la parrilla y sabe qué profesional atiende en qué
franja. Lo que no hay es ninguna referencia desde `encounter_participant` a esa
parrilla.

Se puede reconstruir por fecha y hora, pero reconstruir no es capturar: si la
parrilla se edita después —cosa que pasa— la reconstrucción cambia de respuesta
sobre un hecho que ya ocurrió. R—07 pide lo contrario.

### H-4 · Los códigos IAFAS no son códigos, son siglas

D-1 dejó el financiador colgando del episodio, que era la decisión importante.
Pero `payer.code` guarda `SIS`, `ESSALUD`, `EPS`, `SANIDAD`, `PRIVADO`. SUSALUD
identifica a cada IAFAS con un **código de registro**, y «EPS» no es una IAFAS:
es una categoría que agrupa a varias aseguradoras distintas, que son
financiadores separados y facturan por separado.

**No invento esos códigos.** Hasta cargar el registro oficial, esto queda como
campo declarado incompleto igual que RENIPRESS.

---

## Lo que esto cambia del orden acordado

H-1 debería ir **antes** que el punto 4 (`EncounterReportingProjection`). Una
proyección de reporte construida sobre una columna con dos vocabularios hereda el
problema y lo hace más caro de arreglar: pasa de ser una columna a ser una
columna y un adaptador.

Los demás caben donde estaban:

- H-2 y H-3 son campos del profesional; van con el punto 8 (seam REFEPS), que ya
  toca esa entidad.
- H-4 va con el punto 6 (RENIPRESS), que es la misma clase de trabajo: sustituir
  un identificador local por uno de registro oficial, sin inventarlo.

## Lo que NO propongo tocar

- **La comprobación de alergias.** Opera sobre ATC, que es internacional y ya es
  correcta.
- **Los datos del paciente.** Los seis campos de §5 están completos y canónicos.
- **`diagnosis`.** Tipo, certeza y orden están, y D-2 ya exige el principal.
