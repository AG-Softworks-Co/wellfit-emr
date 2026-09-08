--
-- El `DEFAULT 'NO_IDENTIFICADO'` no es un valor de relleno: es la migración del
-- histórico, y es la decisión C-2 escrita en SQL.
--
-- Toda dispensación anterior a este concepto queda declarada como lo que es:
-- no consta qué producto se entregó. **No se retro-adivina ninguno.** Se podría
-- inferir por el principio activo y la fecha, y sería mentira con apariencia de
-- dato — R—07 prohíbe reescribir el pasado, y un producto inferido pasaría las
-- validaciones y llegaría al regulador como si alguien lo hubiera visto.
--
-- Lo que se pierde es real: esas dispensaciones no son reportables ni
-- trazables por lote. Lo que se gana es que se sabe cuáles.
--
ALTER TABLE `medication_dispense` ADD `product_name` text;--> statement-breakpoint
ALTER TABLE `medication_dispense` ADD `codigo_sismed` text;--> statement-breakpoint
ALTER TABLE `medication_dispense` ADD `origen_dato` text DEFAULT 'NO_IDENTIFICADO' NOT NULL;--> statement-breakpoint
ALTER TABLE `medication_dispense` ADD `sismed_missing_reason` text;--> statement-breakpoint
CREATE INDEX `dispense_origen_idx` ON `medication_dispense` (`origen_dato`);