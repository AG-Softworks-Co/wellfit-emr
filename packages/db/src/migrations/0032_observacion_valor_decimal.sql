-- `observation.value_num` pasa de INTEGER a REAL.
--
-- QUE SE ENCONTRO, Y QUE NO
--
-- La columna se declaro `integer` en el esquema fundacional (0000) y ahi seguia.
-- Es incorrecto para lo que guarda: una temperatura de 36.5, un peso de 68.4,
-- una HbA1c de 7.2. Lo que hay que decir con precision es que **no se perdio
-- ningun dato**, y conviene explicar por que, porque el motivo no es merito de
-- nadie: SQLite aplica *afinidad de tipo*, no tipo estricto. Una columna con
-- afinidad INTEGER solo convierte el valor si la conversion es reversible; un
-- 37.8 no lo es, asi que SQLite lo almaceno como REAL pese a la declaracion.
--
-- Se comprobo fila a fila antes de escribir esto, no se supuso:
--
--   select id, observation_type, value_num, typeof(value_num) from observation
--   where value_num is not null and value_num <> cast(value_num as integer);
--
-- Devolvio exactamente dos filas, ambas con `typeof = 'real'` e intactas:
--   1d52f447-9503-4d62-9e8f-b9f921e17119  temperature  37.8  «37.8»  °C
--   f4b86126-7efb-47af-8e0d-f7b455922962  weight       18.5  «18.5»  kg
--
-- Ninguna otra fila tiene parte decimal, y ninguna aparece truncada respecto de
-- su `value_text`. **No hay valor original que reconstruir, y no se reconstruye
-- ninguno.** Las 60 filas se copian tal cual.
--
-- POR QUE SE CORRIGE ENTONCES
--
-- Porque la clemencia es de SQLite y de nadie mas. Mientras la columna diga
-- INTEGER, la declaracion contradice a su propio contenido, y el dia que esta
-- tabla pase por un `CAST`, por un motor estricto o por un ORM que se crea la
-- declaracion, el entero deja de ser una etiqueta y pasa a ser una regla. Ese
-- dia el .8 de una fiebre desaparece sin que nadie lo note. Se arregla ahora,
-- con dos filas decimales y sesenta en total, y no con la historia clinica de
-- un hospital dentro.
--
-- COMO
--
-- SQLite no sabe cambiar el tipo de una columna con `ALTER TABLE`. Hay que
-- reconstruir la tabla, que es lo que ya se hizo en la 0004 para
-- `availability_schedule`; se sigue el mismo patron para no inventar uno nuevo.
-- `observation` no es destino de ninguna clave foranea ajena —se comprobo—, asi
-- que el `RENAME` no deja referencias colgando.
--
-- ESTA MIGRACION NO CAMBIA NI UN DATO. Solo el tipo declarado de la columna.
-- La correccion de `hba1c` (value_num 72 con value_text «7.2%») NO va aqui: es
-- un error de contenido, no de tipo, y mezclar las dos cosas haria imposible
-- revisar ninguna de las dos.

PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_observation` (
	`id` text PRIMARY KEY NOT NULL,
	`patient_id` text NOT NULL,
	`encounter_id` text NOT NULL,
	`document_version_id` text,
	`observation_type` text NOT NULL,
	`code_system` text,
	`code` text,
	`value_text` text,
	`value_num` real,
	`value_unit` text,
	`observed_at` integer NOT NULL,
	`status` text NOT NULL,
	FOREIGN KEY (`patient_id`) REFERENCES `patient`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_version_id`) REFERENCES `clinical_document_version`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_observation`("id", "patient_id", "encounter_id", "document_version_id", "observation_type", "code_system", "code", "value_text", "value_num", "value_unit", "observed_at", "status") SELECT "id", "patient_id", "encounter_id", "document_version_id", "observation_type", "code_system", "code", "value_text", "value_num", "value_unit", "observed_at", "status" FROM `observation`;--> statement-breakpoint
DROP TABLE `observation`;--> statement-breakpoint
ALTER TABLE `__new_observation` RENAME TO `observation`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `observation_encounter_type_time_idx` ON `observation` (`encounter_id`,`observation_type`,`observed_at`);
