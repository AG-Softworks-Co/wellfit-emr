-- Los tipos de observacion y sus unidades pasan a tener vocabulario.
--
-- QUE HABIA
--
-- `observation.observation_type` y `observation.value_unit` eran texto libre.
-- Se enumeraron contra la base antes de escribir nada: 16 tipos y 11 unidades,
-- todos plausibles, ninguno comprobado. Nada impedia escribir una temperatura
-- en kilos, ni `heart-rate` y `heartRate` como si fueran dos cosas distintas.
--
-- Y habia dos «unidades» que no lo son:
--
--   EVA   es el NOMBRE de una escala, no una unidad.
--   pts   es la abreviatura de «puntos», que tampoco mide nada.
--
-- Un PHQ-9 no se mide en puntos como un peso se mide en kilos: se puntua sobre
-- un maximo. Por eso el vocabulario nuevo separa `measurement` de `scale`, y
-- las escalas no llevan unidad.
--
-- La otra pareja que sobraba: `bpm` y `rpm`. Son la misma unidad —una cuenta
-- por minuto— escrita de dos maneras segun lo que se cuente. UCUM lo llama
-- `/min` y no distingue, porque lo que cambia es el TIPO, no la unidad.
--
-- LA TRADUCCION
--
-- Ninguna equivalencia de aqui es una interpretacion. `blood-pressure-systolic`
-- es «presion sistolica» y `weight` es «peso»; se pasa de kebab-case en ingles
-- a la convencion que ya usa todo el vocabulario de esta plataforma —mayusculas
-- y castellano, como TABLETA, CONSULTA_EXTERNA o INTRAMUSCULAR—. Los 16 tipos
-- se enumeraron uno a uno; no hay tabla de conversion para valores que no
-- existen en la base.
--
-- LO QUE NO SE HACE AQUI
--
-- No se escriben codigos LOINC. LOINC es el estandar de esto y estos conceptos
-- existen ahi, pero **no esta ingerido** y su licencia y version vigente no se
-- han revisado: poner `8480-6` en `code_system` seria citar un catalogo que
-- nadie ha comprobado. El YAML lleva `loinc_hint` a titulo informativo para que
-- el dia que se ingiera el mapeo no haya que reconstruirlo, y ese campo no se
-- valida ni acredita nada. Declarado en GAP-OBS-001.

-- ── 1. Tipos: 16, enumerados contra la base ─────────────────────────────────
UPDATE `observation` SET `observation_type` = 'PRESION_SISTOLICA'       WHERE `observation_type` = 'blood-pressure-systolic';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'PRESION_DIASTOLICA'      WHERE `observation_type` = 'blood-pressure-diastolic';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'FRECUENCIA_CARDIACA'     WHERE `observation_type` = 'heart-rate';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'FRECUENCIA_RESPIRATORIA' WHERE `observation_type` = 'respiratory-rate';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'SATURACION_OXIGENO'      WHERE `observation_type` = 'oxygen-saturation';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'TEMPERATURA'             WHERE `observation_type` = 'temperature';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'PESO'                    WHERE `observation_type` = 'weight';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'TALLA'                   WHERE `observation_type` = 'height';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'ALTURA_UTERINA'          WHERE `observation_type` = 'fundal-height';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'GLUCOSA_AYUNAS'          WHERE `observation_type` = 'glucose-fasting';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'HBA1C'                   WHERE `observation_type` = 'hba1c';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'FLUJO_ESPIRATORIO_PICO'  WHERE `observation_type` = 'peak-flow';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'ESCALA_DOLOR_EVA'        WHERE `observation_type` = 'pain-scale';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'PUNTAJE_PHQ9'            WHERE `observation_type` = 'phq9-score';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'PUNTAJE_GAD7'            WHERE `observation_type` = 'gad7-score';--> statement-breakpoint
UPDATE `observation` SET `observation_type` = 'PUNTAJE_SCORAD'          WHERE `observation_type` = 'scorad-score';--> statement-breakpoint

-- ── 2. Unidades de las medidas ──────────────────────────────────────────────
-- `bpm` y `rpm` caen las dos en `POR_MINUTO`: son la misma unidad y lo que las
-- distinguia era el tipo, que ahora lo dice por su cuenta.
UPDATE `observation` SET `value_unit` = 'MM_HG'         WHERE `value_unit` = 'mmHg';--> statement-breakpoint
UPDATE `observation` SET `value_unit` = 'POR_MINUTO'    WHERE `value_unit` IN ('bpm','rpm');--> statement-breakpoint
UPDATE `observation` SET `value_unit` = 'PORCENTAJE'    WHERE `value_unit` = '%';--> statement-breakpoint
UPDATE `observation` SET `value_unit` = 'GRADO_CELSIUS' WHERE `value_unit` = '°C';--> statement-breakpoint
UPDATE `observation` SET `value_unit` = 'KG'            WHERE `value_unit` = 'kg';--> statement-breakpoint
UPDATE `observation` SET `value_unit` = 'CM'            WHERE `value_unit` = 'cm';--> statement-breakpoint
UPDATE `observation` SET `value_unit` = 'MG_DL'         WHERE `value_unit` = 'mg/dL';--> statement-breakpoint
UPDATE `observation` SET `value_unit` = 'L_MIN'         WHERE `value_unit` = 'L/min';--> statement-breakpoint

-- ── 3. Las escalas se quedan SIN unidad ─────────────────────────────────────
-- `EVA` y `pts` no se traducen a ninguna unidad nueva porque no eran unidades.
-- El dato que llevaban —que era una escala— ahora lo dice el tipo, y el maximo
-- lo declara el vocabulario. La columna queda nula, que es lo correcto: no se
-- pierde informacion, se deja de fingir que la habia.
UPDATE `observation` SET `value_unit` = NULL
WHERE `value_unit` IN ('EVA','pts');
