-- La psicologa y la nutricionista dejan de llevar `physician`.
--
-- QUE DECIA LA COLUMNA, Y POR QUE NO ERA MENTIRA
--
-- `practitioner_role.role_code` es el rol de ACCESO. Cuando la 0030 dejo a la
-- psicologa y a la nutricionista con `physician`, no se equivoco: ese valor
-- describia con exactitud lo que el sistema les permitia hacer. El problema no
-- estaba en la columna, estaba en los permisos — y entre ellos, prescribir.
--
-- POR QUE NO SE PODIA ARREGLAR HASTA AHORA
--
-- Porque prescribir no tenia permiso propio: iba montado sobre
-- `clinical_records.write`, que es el permiso de escribir en el expediente.
-- Mientras las dos cosas compartieran permiso, no habia forma de dar de alta a
-- una psicologa con expediente y sin receta: o las dos o ninguna.
--
-- Eso es lo que bloqueaba GAP-ROL-001, y no la falta de roles. Separar
-- `prescriptions.write` fue lo que permitio describirlos.
--
-- QUE SE HACE
--
-- El rol se deduce de la PROFESION, que desde la 0030 vive en
-- `practitioner.professional_type` y desde la 0031 es correcta. No se deduce
-- del nombre de la persona ni de su especialidad: la profesion es el dato que
-- determina que puede hacer alguien, y es el que hay.
--
-- SOLO DOS. Y hay que decir por que no cuatro, porque los otros dos roles
-- nuevos —`laboratory` e `imaging`— existen desde este mismo bloque y aqui no
-- se usan:
--
--   PATCLI (Patologia Clinica) y RADIOL (Radiologia) son especialidades
--   MEDICAS. Quien las ejerce es medico y su profesion es `physician`, asi que
--   su rol sigue siendo `physician` — correctamente. `laboratory` e `imaging`
--   son para el personal tecnico de esos servicios, que hoy no existe en la
--   base. Reasignar al patologo o al radiologo «porque trabajan en el
--   laboratorio» seria repetir el error que la 0030 corrigio: confundir el
--   SERVICIO donde alguien trabaja con lo que alguien ES.

UPDATE `practitioner_role` SET `role_code` = 'psychology'
WHERE `role_code` = 'physician'
  AND `practitioner_id` IN (
    SELECT `id` FROM `practitioner` WHERE `professional_type` = 'psychologist'
  );
--> statement-breakpoint

UPDATE `practitioner_role` SET `role_code` = 'nutrition'
WHERE `role_code` = 'physician'
  AND `practitioner_id` IN (
    SELECT `id` FROM `practitioner` WHERE `professional_type` = 'nutritionist'
  );
