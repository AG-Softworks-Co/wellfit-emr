-- Cuatro conceptos que compartian columna, y un vocabulario que no se cumplia.
--
-- Escrita a mano por lo mismo que la 0028 y la 0029: hay datos que traducir, y
-- una traduccion no la genera un diff de esquema. Lo que aqui se mueve no se
-- pierde: `practitioner_role.role_code` guardaba especialidades y servicios, y
-- esos valores se reparten a la columna que les corresponde antes de que
-- `role_code` pase a significar solo «rol».

-- ── practitioner.professional_type ──────────────────────────────────────────
-- La profesion estaba en `professional-types.v0.yaml` y no llegaba a la base.
-- Lo unico escrito era el colegio, del que habia que deducirla hacia atras.
ALTER TABLE `practitioner` ADD `professional_type` text;
--> statement-breakpoint

-- Se deduce del colegio, que es el dato que si estaba. No es adivinar: el
-- colegio determina la profesion de forma univoca —CMP solo colegia medicos—.
-- Lo que no se pueda deducir queda nulo, que es lo honesto.
UPDATE `practitioner` SET `professional_type` = CASE `professional_college`
	WHEN 'CMP'  THEN 'physician'
	WHEN 'CEP'  THEN 'nurse'
	WHEN 'CQFP' THEN 'pharmacist'
	WHEN 'CPsP' THEN 'psychologist'
	WHEN 'CNP'  THEN 'nutritionist'
	WHEN 'COP'  THEN 'dentist'
	WHEN 'CTMP' THEN 'medical_technologist'
	WHEN 'CTSP' THEN 'social_worker'
	ELSE NULL
END
WHERE `professional_college` IS NOT NULL;
--> statement-breakpoint

-- ── practitioner_role.specialty_code ────────────────────────────────────────
ALTER TABLE `practitioner_role` ADD `specialty_code` text;
--> statement-breakpoint

-- `role_code` guardaba el nombre de la especialidad en castellano. Se traduce
-- al codigo del catalogo y se muda a su columna. Los nombres de aqui son los
-- que la siembra escribio; cualquier otro valor queda sin traducir y se trata
-- mas abajo.
UPDATE `practitioner_role` SET `specialty_code` = CASE `role_code`
	WHEN 'Medicina General'           THEN 'MEDGEN'
	WHEN 'Medicina Familiar'          THEN 'MEDFAM'
	WHEN 'Medicina Interna'           THEN 'MEDINT'
	WHEN 'Pediatría'                  THEN 'PEDIAT'
	WHEN 'Ginecología y Obstetricia'  THEN 'GINOBS'
	WHEN 'Cirugía General'            THEN 'CIRGEN'
	WHEN 'Ortopedia y Traumatología'  THEN 'ORTOPE'
	WHEN 'Cardiología'                THEN 'CARDIO'
	WHEN 'Dermatología'               THEN 'DERMAT'
	WHEN 'Psiquiatría'                THEN 'PSIQUI'
	WHEN 'Neumología'                 THEN 'NEUMOL'
	WHEN 'Endocrinología'             THEN 'ENDOCR'
	WHEN 'Gastroenterología'          THEN 'GASTRO'
	WHEN 'Radiología'                 THEN 'RADIOL'
	-- «Fisiatría» es el nombre coloquial de Medicina de Rehabilitacion.
	WHEN 'Fisiatría'                  THEN 'MEDREH'
	-- «Laboratorio Clínico» es el SERVICIO; la especialidad es Patologia Clinica.
	WHEN 'Laboratorio Clínico'        THEN 'PATCLI'
	-- «Urgencias» era a la vez el termino colombiano y una confusion de ejes:
	-- la especialidad es Medicina de Emergencias; el servicio, la UPSS EMERGENCIA.
	WHEN 'Urgencias'                  THEN 'MEDEME'
	WHEN 'Psicología Clínica'         THEN 'PSICLI'
	WHEN 'Nutrición Clínica'          THEN 'NUTCLI'
	ELSE NULL
END;
--> statement-breakpoint

-- Ahora `role_code` pasa a significar solo «rol». Se deduce de la profesion,
-- que es lo que de verdad determina la funcion asistencial.
--
-- «Enfermería Jefe» merece parrafo aparte: estaba escrito como si fuera una
-- especialidad y es un ROL de enfermeria. Al no existir como especialidad, la
-- traduccion de arriba lo dejo nulo —correctamente— y aqui se convierte en el
-- rol que siempre fue.
UPDATE `practitioner_role` SET `role_code` = 'nurse'
WHERE `role_code` = 'Enfermería Jefe';
--> statement-breakpoint

-- «Farmacia» era el SERVICIO donde trabaja, no su rol. El rol es `pharmacy`.
UPDATE `practitioner_role` SET `role_code` = 'pharmacy'
WHERE `role_code` = 'Farmacia';
--> statement-breakpoint

-- El resto tenia una especialidad escrita en `role_code`: su rol pasa a ser
-- `physician`. Solo se tocan las filas cuya especialidad se pudo traducir, para
-- no reetiquetar a ciegas lo que no se entendio.
--
-- OJO CON LO QUE ESTO DICE Y LO QUE NO. La psicologa y la nutricionista quedan
-- tambien con `role_code = 'physician'`, y no es un error de traduccion: esta
-- columna es el ROL DE ACCESO, y hoy no existe un rol clinico propio para esas
-- profesiones (`CLINICAL_ROLES` en `security/permissions.ts` no lo declara).
-- Escribir `physician` dice la verdad sobre los permisos que tienen; lo que NO
-- dice —y antes si pretendia decir— es su profesion, que ahora vive donde
-- corresponde, en `practitioner.professional_type`. El rol que les falta esta
-- declarado como GAP-ROL-001.
UPDATE `practitioner_role` SET `role_code` = 'physician'
WHERE `specialty_code` IS NOT NULL
  AND `role_code` NOT IN ('physician','nurse','pharmacy','reception','billing','auditor','security_admin','patient_portal','support');
--> statement-breakpoint

CREATE INDEX `practitioner_role_specialty_idx` ON `practitioner_role` (`specialty_code`,`end_at`);
--> statement-breakpoint

-- ── service_unit.service_code → UPSS canonico ───────────────────────────────
-- Las abreviaturas propias no estaban en ningun catalogo. No se pierde nada al
-- traducirlas: `URG` duplicaba `care_setting = 'urgent-care'`, y el «24H» ya
-- estaba en el nombre de la unidad («Urgencias 24 horas»).
UPDATE `service_unit` SET `service_code` = 'CONSULTA_EXTERNA'        WHERE `service_code` = 'CON-EXT';
--> statement-breakpoint
UPDATE `service_unit` SET `service_code` = 'EMERGENCIA'              WHERE `service_code` = 'URG-24H';
--> statement-breakpoint
UPDATE `service_unit` SET `service_code` = 'DIAGNOSTICO_POR_IMAGENES' WHERE `service_code` = 'IMG-DX';
--> statement-breakpoint
UPDATE `service_unit` SET `service_code` = 'PATOLOGIA_CLINICA'        WHERE `service_code` = 'LAB-CLI';
--> statement-breakpoint

-- Solo esos cuatro. Son los unicos que existen: se comprobo contra la base
-- sembrada antes de escribir la traduccion, en vez de suponer un juego de
-- abreviaturas que nadie escribio nunca.

-- «Urgencias 24 horas» pasa a «Emergencia 24 horas». No es cosmetica: el
-- vocabulario UPSS dice EMERGENCIA, que es el termino peruano, y dejar el
-- nombre en «Urgencias» mantiene vivo en pantalla justo lo que el codigo acaba
-- de retirar.
UPDATE `service_unit` SET `name` = 'Emergencia 24 horas'
WHERE `name` = 'Urgencias 24 horas';
