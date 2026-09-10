-- Una HbA1c de 72 %.
--
-- La fila `3c2d8762-efdc-4ccc-b912-dbf17dbb3968` dice:
--
--   observation_type = 'hba1c'
--   value_num        = 72
--   value_text       = '7.2%'
--   value_unit       = '%'
--
-- Los tres campos no pueden ser ciertos a la vez. Una hemoglobina glicosilada
-- se mide en porcentaje y no pasa del 20 ni en el peor descontrol; un 72 % no
-- es una cifra alta, es una cifra imposible. Lo que hubo fue un punto decimal
-- que se cayo al ESCRIBIR la siembra —`seed.ts` tenia literalmente
-- `valueNum: 72, valueText: "7.2%"`—, no al guardarla: esto no es el
-- truncamiento que se buscaba en la 0032, y de hecho la 0032 comprobo que
-- truncamiento no hubo ninguno.
--
-- POR QUE SE PUEDE CORREGIR SIN INVENTAR NADA
--
-- Porque el valor correcto no hay que deducirlo: esta escrito al lado. El
-- propio `value_text` dice «7.2%» y la unidad dice «%». No se reconstruye una
-- cifra de memoria ni se estima a partir de nada; se hace coincidir el campo
-- numerico con el campo de texto que siempre estuvo bien.
--
-- Esa es la unica razon por la que esta migracion existe y por la que se limita
-- a una fila. Donde no haya un `value_text` que lo respalde, no se toca nada.
--
-- SE CONDICIONA A PROPOSITO
--
-- El `WHERE` exige que el valor siga siendo 72 y que el texto siga siendo
-- «7.2%». Si alguien lo arreglo antes por otro camino, esta migracion no hace
-- nada en vez de reescribir encima de una correccion ajena.
--
-- La siembra ya quedo corregida en el mismo cambio, asi que una base nueva nace
-- con 7.2 y no necesita pasar por aqui.

UPDATE `observation`
SET `value_num` = 7.2
WHERE `observation_type` = 'hba1c'
  AND `value_num` = 72
  AND `value_text` = '7.2%'
  AND `value_unit` = '%';
