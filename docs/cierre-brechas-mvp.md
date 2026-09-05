# Cierre de brechas del MVP asistencial

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-agenda-admision` |
| Alcance | RBAC del maestro institucional, cita↔atención, parrilla↔responsabilidad, catálogo EAPB |
| Tests | 432 (antes 425) |

Este documento recoge cuatro arreglos que salieron de revisar el flujo
asistencial completo contra el código, no contra la memoria. Tres eran huecos
reales; el cuarto era un catálogo que nunca existió con el nombre que se le
daba.

---

## 1. El maestro institucional estaba abierto

**Qué pasaba.** `facilities`, `payers` y `practitioner-roles` usaban
`protectedProcedure` a secas: **30 procedimientos** que cualquier sesión
autenticada podía leer *y escribir*. Se podían crear sedes, borrar aseguradoras
o reasignar responsabilidades de profesionales sin tener ningún permiso
concreto. (`coverage`, `patient-identifiers` y `patient-contacts` sí estaban
protegidos; el hueco eran esos tres.)

La navegación tampoco tenía permiso propio: `nav-permissions.ts` gateaba
`/facilities/*` con permisos prestados — `encounters.write`, `admin.users.read`,
`billing.read` — porque no había uno que dijera lo que realmente se estaba
autorizando.

**Qué se hizo.** Dos permisos nuevos, 26 → 28:

| Permiso | Quién lo tiene | Por qué |
|---|---|---|
| `facilities.read` | physician, nurse, reception, scheduling_admin, billing, auditor, security_admin | Lo necesitan para trabajar: selector de sede, aseguradora al crear una cobertura, profesional en la agenda |
| `facilities.write` | **solo** security_admin | Registrar una sede o un profesional es un acto administrativo |

El registro de un profesional incluye su documento, así que el maestro no es
«solo configuración»: también es dato personal. Por eso la escritura queda en un
único rol y no se reparte por comodidad.

Los 30 procedimientos quedaron repartidos en 20 de lectura y 14 de escritura.
`sync-rbac` insertó los 2 permisos y 8 concesiones nuevas.

**En la interfaz.** Se creó `components/permission-gate.tsx`, reutilizable en
todo el HIS:

- `<PermissionGate permission={...}>` oculta un control. Mientras
  `useMyAccess` carga no pinta nada, para no mostrar y esconder el botón en el
  primer render.
- `<ReadOnlyNotice permission={...} />` explica la ausencia: «Solo lectura: tu
  rol puede consultar esta información, pero no modificarla». Sin el aviso, un
  botón que falta se lee como un fallo del sistema.

Aplicado a las seis pantallas del maestro, en la barra de acciones y en los
botones de editar/eliminar de cada fila.

**El servidor sigue siendo quien decide.** La interfaz es la segunda mitad, no
la garantía. Comprobado saltándose la interfaz con `fetch` directo desde la
sesión de Admisión:

| Llamada | Resultado |
|---|---|
| `payers.list` | 200, 4 registros |
| `payers.create` | **403 Access denied** |
| `facilities.createSite` | **403 Access denied** |
| `practitionerRoles.create` | **403 Access denied** |

Y en pantalla, con esa misma sesión: 0 botones «Nuevo pagador», 0 «Editar»,
0 «Eliminar», 4 enlaces «Ver», aviso de solo lectura visible.

Se añadieron 4 tests de control de acceso en `facilities.test.ts`, incluido que
`patient_portal` no puede **ni leer** el maestro.

---

## 2. Cerrar la atención no cerraba la cita

**Qué pasaba.** `encounters.close` no tocaba la tabla `appointment` — ni una
referencia en todo el archivo. La cita se quedaba «en sala» indefinidamente y
alguien tenía que marcarla «atendida» a mano en la agenda. El contador de
atendidas del panel operativo dependía de disciplina manual, no del sistema.

**Qué se hizo.** `completeAppointmentForEncounter` en
`packages/api/src/routers/encounters.ts`. Al cerrar la atención busca la cita
enlazada por `encounter_id` y la avanza a `completed`.

Tres decisiones que importan:

- **Solo avanza si la máquina de estados lo permite.** Usa
  `canTransitionAppointment`, así una cita ya cancelada o marcada como
  inasistencia no se pisa.
- **No tumba el cierre clínico.** Cerrar la atención es el acto importante y ya
  quedó guardado; si el cierre de la cita falla, no se revierte.
- **Deja rastro.** Emite `scheduling.appointment.complete` con el paciente.

**Comprobado de punta a punta** con el médico y una cita real:

```
cita antes:   arrived
cierre:       finished
cita después: completed
```

Y la cadena de auditoría quedó completa:

```
scheduling.appointment.arrived          [appointment]  success
scheduling.appointment.start_encounter  [encounter]    success
scheduling.appointment.start_encounter  [appointment]  success
scheduling.appointment.complete         [appointment]  success
encounters.write                        [encounter]    success
```

4 tests nuevos: transición correcta, no pisar cancelada, atención sin cita, y
el caso base.

---

## 3. La parrilla no miraba la responsabilidad del profesional

**Qué pasaba.** `createSchedule` validaba que el profesional existiera y
estuviera activo, pero no que tuviera un `practitioner_role` vigente en esa
sede. Los dos maestros no se hablaban: se podía armar la agenda de un médico en
una sede donde no ejerce, y el paciente acababa citado con alguien que nunca
iba a estar ahí.

**Qué se hizo.** `assertPractitionerIsResponsibleAt` en `scheduling.ts`. Un rol
sin sede vale para toda la organización. La vigencia se comprueba contra el
primer día de la parrilla; **no** se exige que cubra el rango completo porque
los contratos se renuevan y bloquear por eso sería ruido, no seguridad.

La fecha de la parrilla es `AAAA-MM-DD` y la del rol es marca de tiempo: se
comparan al mediodía local para que ningún desfase de zona horaria mueva el día.

**Comprobado:**

| Caso | Resultado |
|---|---|
| Parrilla antes del inicio del rol (2023, rol desde 2024) | **400** con el mensaje que dice dónde asignarlo |
| Sede donde no ejerce | **403** — lo ataja antes `siteScopedProcedure` |
| Su propia sede, fecha válida | 200, 8 cupos generados |

**Nota honesta:** en la sede ajena el rechazo vino del alcance de sede que ya
existía, no de esta validación. La comprobación de sede que se añadió es
defensa en profundidad para un actor con alcance sobre varias sedes; la que
aporta cobertura nueva de verdad es la de **vigencia**.

Los 20 profesionales del entorno tienen rol vigente, así que el cambio no
rompe datos existentes.

---

## 4. El catálogo EAPB no estaba vacío: estaba mal nombrado

**Qué pasaba.** `RIPS_TABLE_NAMES.entidadResponsablePago` apuntaba a
`"EntidadResponsablePago"`, con **0 filas** en base y **ningún consumidor**.

La causa no era una sincronización fallida: **ese nombre nunca existió en el
feed de SISPRO**. El catálogo real se publica como `CodigoEAPByNit` y ya estaba
sincronizado con **1.717 entidades**, con código EAPB, razón social y NIT.

**Qué se hizo.**

1. La clave pasó a `RIPS_TABLE_NAMES.eapb → "CodigoEAPByNit"`, documentando por
   qué.
2. `payers.searchEapb`: busca por código o razón social, devuelve el NIT desde
   `extra_data.Extra_V`.
3. Validación al crear y al actualizar un pagador. El código del pagador es lo
   que viaja en el RIPS: si aquí entra un código inventado, el error no aparece
   ahora sino meses después, cuando el ministerio rechaza el archivo.
4. **Solo aplica a entidades del sistema de salud** (`eps`, `eapb`, `arl`,
   `ccf`, `entidad`). Una IPS, un particular o una póliza no tienen código EAPB
   y no deben bloquearse por esto. El criterio del servidor y el de la interfaz
   son el mismo.
5. En la pantalla de Pagadores, al elegir tipo **EPS** o **ARL** el campo de
   código deja de ser texto libre y pasa a ser buscador del catálogo oficial.
   Al seleccionar, la razón social se autocompleta.

**Comprobado:**

| Caso | Resultado |
|---|---|
| Buscar «SANITAS» | 4 coincidencias reales con NIT (EPS005, EPSS05, EMP015, EMP023) |
| Seleccionar EPS005 | Autocompleta razón social; guarda correctamente |
| EPS con código `ZZZ999` | **400** — «no existe en el catálogo EAPB de SISPRO» |
| Particular con código interno | **200** — no se le exige EAPB |

Los 3 pagadores que ya existían tienen códigos EAPB válidos, así que la
validación no invalida datos previos.

---

## Verificación global

| Comprobación | Resultado |
|---|---|
| Tests | **432 pass, 0 fail** (antes 425) |
| `biome check` sobre los 37 archivos tocados | Limpio |
| `tsc --noEmit` en `packages/api` y `apps/web` | Limpio |
| `vite build` | Correcto, 14.96 s |
| Consola del navegador en carga limpia | 0 errores (los 403 vistos son las pruebas de denegación deliberadas) |

**Nota sobre el entorno de desarrollo.** `bun test` a secas falla con «Invalid
environment variables»; hay que cargar `apps/server/.env` primero. Y ese
`DATABASE_URL` es relativo a `apps/server`, así que los scripts lanzados desde
la raíz necesitan `DATABASE_URL="file:local.db"`.

**Dato mutado en la prueba E2E:** la cita `10adeceb…` quedó `completed` con la
atención `da261d0b…` asociada. Es un registro coherente (paciente atendido y
cerrado), pero se creó probando, no operando.

---

## Lo que sigue faltando

Nada de esto cambió con este trabajo; queda anotado para no perderlo:

- **Firma con certificado.** Lo que hay es hash SHA-256 sobre metadatos:
  demuestra integridad, no autoría ante un tercero (Res. 866/2021).
- **Constructor FHIR R4 de bundles IHCE.** `ihce-bundles` acepta
  `bundleJson: z.any()`; el bundle no lo garantiza el sistema.
- **API FHIR de salida.** Ni un endpoint `/fhir/*`.
- **Enfermería sin superficie.** El rol tiene permisos clínicos casi de médico,
  pero no hay pantallas propias: ni triage, ni signos vitales como flujo, ni
  registro de administración de medicamentos (la tabla existe, sin UI).
- **Portal del paciente.** Rol y permisos existen; pantallas, ninguna.
- ~~**Validación de interacciones y alergias** al prescribir.~~ **Cerrado el
  2026-09-05** (R—08 y R—09 en `docs/governance/invariantes-clinicas.md`):
  cotejo por grupo ATC de cuarto nivel, bloqueo con justificación clínica
  obligatoria y acta en la cadena de auditoría. Con dos salvedades que siguen
  abiertas: el catálogo de interacciones **no está firmado por farmacia**, y la
  **dosis máxima** no se puede calcular porque la prescripción no guarda tomas
  por día.
- **Urgencias, hospitalización, farmacia, laboratorio.** Sin modelo. Solo
  aplican si el alcance pasa de ambulatorio.
