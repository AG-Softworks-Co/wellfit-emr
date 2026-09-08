--
-- Las citas que ya existen se declaran `grid` por el `DEFAULT`, y eso es una
-- afirmacion que no se puede comprobar: nacieron cuando la puerta directa no
-- distinguia. Se asume el valor benigno a proposito — marcarlas todas como
-- extemporaneas seria peor, acusaria de irregulares a citas que en su mayoria
-- salieron de la parrilla. Lo que se mide desde hoy es fiable; lo anterior es
-- desconocido, y queda dicho aqui para que nadie lea una serie historica de
-- «0 citas fuera de parrilla» como un dato.
--
ALTER TABLE `appointment` ADD `booking_origin` text DEFAULT 'grid' NOT NULL;--> statement-breakpoint
ALTER TABLE `appointment` ADD `extemporaneous_reason` text;