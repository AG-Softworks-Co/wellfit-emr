-- Lo que la 0030 dejo sin canonizar, y las tres profesiones que dedujo mal.
--
-- La 0030 conecto las validaciones y tradujo los codigos UPSS, pero **no toco
-- las filas ya escritas** de forma farmaceutica ni de unidad de dosis. El
-- router canoniza al escribir; las recetas anteriores se quedaron como estaban.
-- El resultado es el peor de los dos mundos: una barrera que impide escribir
-- «Tableta» y una base llena de «Tableta».
--
-- Escrita a mano, como las tres anteriores, y por lo mismo: traduce datos.
-- Los valores de aqui no son un juego de abreviaturas supuesto: se enumeraron
-- contra la base real antes de escribir la traduccion.

-- ── Formas farmaceuticas ────────────────────────────────────────────────────
-- Solo hay una en la base: «Tableta». Se escribe como codigo, que es lo que la
-- columna guarda desde que existe el vocabulario.
UPDATE `medication_order` SET `dosage_form` = 'TABLETA' WHERE `dosage_form` = 'Tableta';
--> statement-breakpoint

-- ── Unidades de dosis ───────────────────────────────────────────────────────
-- «tableta» y «capsula» son el mismo codigo escrito en minusculas y con tilde.
UPDATE `medication_order` SET `dose_unit` = 'TABLETA' WHERE `dose_unit` = 'tableta';
--> statement-breakpoint
UPDATE `medication_order` SET `dose_unit` = 'CAPSULA' WHERE `dose_unit` = 'cápsula';
--> statement-breakpoint

-- «inhalacion» es distinto: no era una variante ortografica, es que **no estaba
-- en el vocabulario**. Lo que describe es lo que el vocabulario llama `PUFF`.
-- Se traduce al codigo que ya existe en vez de inventar uno nuevo para
-- acomodar el dato.
UPDATE `medication_order` SET `dose_unit` = 'PUFF' WHERE `dose_unit` = 'inhalación';
--> statement-breakpoint

-- ── Las tres profesiones que la 0030 no pudo deducir bien ───────────────────
-- La 0030 saco la profesion del colegio, que es univoco. El problema es que el
-- colegio venia mal de origen: la siembra antigua escribia `CMP` a los veinte
-- profesionales, incluidas la enfermera, la psicologa y la nutricionista. De un
-- dato equivocado no se deduce uno correcto.
--
-- Aqui si hay de donde sacarlo: la ESPECIALIDAD dice a que profesion pertenece,
-- porque `specialties.v0.yaml` lo declara. Se corrige por ahi y no por el
-- nombre de la persona, que seria una lista de casos particulares disfrazada de
-- migracion.

UPDATE `practitioner` SET `professional_type` = 'psychologist', `professional_college` = 'CPsP'
WHERE `id` IN (
	SELECT `practitioner_id` FROM `practitioner_role` WHERE `specialty_code` = 'PSICLI'
);
--> statement-breakpoint

UPDATE `practitioner` SET `professional_type` = 'nutritionist', `professional_college` = 'CNP'
WHERE `id` IN (
	SELECT `practitioner_id` FROM `practitioner_role` WHERE `specialty_code` = 'NUTCLI'
);
--> statement-breakpoint

-- La enfermera no tiene especialidad —ni se le inventa una— asi que se
-- reconoce por su ROL, que la 0030 si dedujo bien desde «Enfermeria Jefe».
UPDATE `practitioner` SET `professional_type` = 'nurse', `professional_college` = 'CEP'
WHERE `id` IN (
	SELECT `practitioner_id` FROM `practitioner_role`
	WHERE `role_code` = 'nurse' AND `specialty_code` IS NULL
);

--> statement-breakpoint
-- ── El codigo IPRESS de las sedes ya catalogadas ────────────────────────────
-- La 0029 creo la columna vacia porque no habia de donde sacar el valor sin
-- pasar por la siembra. Pero si lo hay: `config/master-data/facilities.v0.yaml`
-- lo declara con procedencia —el crosswalk de la Conectaton IPRESS— y es el
-- mismo valor que escribiria el seed.
--
-- Solo HGK. El Policlinico lo declara `null` en el catalogo, y un hueco
-- declarado no se rellena para que la columna se vea completa.
UPDATE `site` SET `ipress_code` = '00018580' WHERE `site_code` = 'HGK' AND `ipress_code` IS NULL;
