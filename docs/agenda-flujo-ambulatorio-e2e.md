# Auditoría E2E del flujo ambulatorio y de agenda

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-agenda-admision` |
| Método | Ejecución real contra el sistema, no lectura de código |
| Tests | 450 (antes 432) |

Se recorrió el ciclo completo —de la entrada del paciente a su salida— con las
sesiones reales de Admisión, Médico y Maestro de Agenda. Aparecieron **cuatro
fallos**, dos de ellos bloqueantes. Ninguno se veía leyendo el código: los tres
primeros solo aparecen cuando se ejecuta el flujo entero de corrido.

---

## Fallo 1 — Admisión no podía agendar al paciente que acababa de registrar

**Bloqueante.** Era un círculo cerrado.

El alcance horizontal decide si un actor alcanza a un paciente mirando en qué
sedes tiene **citas o atenciones**. Un paciente recién creado no tiene ninguna
de las dos, así que no tenía vínculo con ninguna sede, y
`patientMatchesActorHorizontalScope` devolvía `false` para todo actor ligado a
una sede.

El vínculo nace de la primera cita. Pero para crear esa cita hacía falta el
vínculo. Admisión registraba al paciente y acto seguido recibía **403** al
intentar agendarlo.

Afectaba a **todo rol ligado a una sede**, que es el montaje normal de una IPS
—en el entorno, tanto `reception` como `physician` lo están—. El actor con
alcance de organización no lo sufría porque su rama ya trataba «sin vínculos»
como alcanzable; la rama de sede hacía lo contrario. Era una inconsistencia
entre las dos ramas de la misma función.

**Aislado empíricamente**, misma sesión de Admisión, mismo minuto:

| Paciente | Resultado al agendar |
|---|---|
| Con citas previas en la sede | **200** — cita creada |
| Recién creado por ese mismo usuario | **403 Access denied** |

**Arreglo.** Un paciente sin ninguna cita ni atención pasa a ser alcanzable
también para el actor ligado a una sede. No abre nada: un paciente sin citas ni
atenciones no tiene información clínica en ninguna sede, y el permiso
(`patients.read` / `patients.write`) se sigue exigiendo aparte. En cuanto existe
la primera cita el vínculo queda creado y vuelve a mandar el alcance por sede.

Se añadieron **10 tests** en `patient-horizontal-scope.test.ts` —la función no
tenía ninguno— incluido el caso que el alcance existe para impedir: un actor de
la sede A **no** alcanza al paciente atendido solo en la sede B.

---

## Fallo 2 — El sobrecupo era inalcanzable para los nueve roles

**Bloqueante.** Funcionalidad completa, escrita y probada… que nadie podía
ejecutar.

`bookOverbooking` exigía `scheduling.manage` **y** acceso de escritura al
paciente. Esos dos permisos no coinciden en ningún rol:

| Rol | `scheduling.manage` | `patients.write` |
|---|---|---|
| reception | ✗ | ✓ |
| physician / nurse | ✗ | ✓ |
| scheduling_admin | ✓ | ✗ |
| security_admin | ✓ | ✗ |

La intersección era **vacía**. El sobrecupo —una de las funciones insignia del
rediseño de agenda— no lo podía hacer nadie.

El motivo de fondo: se estaba usando `scheduling.manage` («administro la
estructura de la agenda») para autorizar algo distinto («excedo la capacidad de
esta agenda concreta»). El Maestro de Agenda deliberadamente **no** tiene
permisos sobre pacientes, y darle `patients.write` para tapar esto habría roto
el diseño del rol.

**Arreglo.** Un permiso propio, `scheduling.overbook`, otorgado a
**Admisión** — que es donde llega la petición y donde se escribe la
justificación. El procedimiento sigue exigiendo además el acceso al paciente y
la justificación obligatoria.

**Verificado** con la sesión de Admisión: sin `overbookingReason` → 400; con
justificación → **200**, cita creada. El Maestro de Agenda sigue sin poder, que
es lo correcto: administra la estructura, no agenda pacientes.

**Para que no vuelva a pasar** se añadió `permission-reachability.test.ts`, que
comprueba que todo procedimiento que combina permisos sea ejecutable por algún
rol, que ningún permiso del catálogo quede huérfano, y que el Maestro de Agenda
siga sin permisos sobre pacientes.

---

## Fallo 3 — La lista del día mostraba los pacientes de ayer

`dailyWorklist` y `dayAvailability` reciben un día calendario y lo normalizaban
con `new Date(input.date)` seguido de `setHours(0,0,0,0)`.

`z.coerce.date()` interpreta `"2026-08-31"` como **medianoche UTC**. En Colombia
(UTC-5) eso es el 30 de agosto a las 19:00, y `setHours` lo lleva al inicio del
**30**. La ventana consultada era el día anterior.

La interfaz no lo notaba porque manda `new Date("2026-08-31T00:00:00")`, sin
`Z`, que ya es hora local. Cualquier integración, script o informe impreso que
mandara la fecha sola recibía el día equivocado **sin ningún aviso**.

**Medido**, mismo día y misma sede:

| Entrada | Citas devueltas |
|---|---|
| `"2026-08-31"` | **0** |
| Instante de medianoche local | **7** |

**Arreglo.** `localDaySchema` resuelve siempre el día calendario en la zona del
servidor: una cadena `AAAA-MM-DD` se construye como medianoche local, y una
marca de tiempo completa se respeta y solo se lleva al inicio de su día. El
contrato anterior sigue funcionando igual.

Tras el arreglo, las dos formas devuelven **7**.

---

## Fallo 4 — Un código mal escrito salía como «Internal server error»

`validateRipsCode` lanzaba un `Error` pelado. oRPC lo convertía en **500**, así
que el médico que tecleaba un CIE-10 inexistente veía «Internal server error» y
no llegaba a enterarse de que el problema era el código.

Afectaba a diagnósticos, procedimientos, atenciones y pacientes — todo lo que
valida contra catálogo SISPRO. El mensaje correcto ya existía dentro; solo no
salía.

**Arreglo.** `BAD_REQUEST` en vez de `Error`. Nadie lo capturaba, así que el
cambio es contenido.

| | Antes | Ahora |
|---|---|---|
| CIE-10 inexistente | 500 · «Internal server error» | **400** · «Código RIPS inválido: «NOEXISTE» no existe en el catálogo CIE10 de SISPRO.» |

---

## El ciclo completo, ejecutado

Todo lo siguiente se corrió de verdad, con las sesiones de cada rol:

| # | Paso | Rol | Resultado |
|---|---|---|---|
| 1 | Antiduplicado | Admisión | 0 coincidencias |
| 2 | Crear paciente | Admisión | 200 |
| 3 | Especialidades | Admisión | 18 reales |
| 4 | Buscar cupo | Admisión | **200 cupos** en el rango |
| 5 | Agendar | Admisión | 200 — *antes fallaba aquí* |
| 6 | Comprobante | Admisión | 15 campos |
| 7 | Reprogramar | Admisión | 200 |
| 8 | Confirmar | Admisión | 200 |
| 9 | Salto ilegal a «atendida» | Admisión | **400** · «No es posible pasar la cita de "confirmada" a "atendida".» |
| 10 | Marcar «en sala» | Admisión | 200 |
| 11 | Lista del día | Admisión | 7 citas |
| 12 | Historial de la cita | Admisión | 4 eventos |
| 13 | Abrir atención | Médico | 200 |
| 14 | Cerrar atención | Médico | `finished` |
| 15 | Cita al cerrar | — | **`completed` automático** |

### Maestro de Agenda

| Operación | Resultado |
|---|---|
| Impacto previo del bloqueo | 12 cupos afectados, 0 citas — **antes de tocar nada** |
| Crear bloqueo | 200 · 12 cupos bloqueados |
| Cupos reservables | 24 → **12** |
| Liberar bloqueo | 200 · 12 cupos devueltos |
| Cupos tras liberar | **24** |
| Parrilla de profesional sin rol vigente | 400 con el mensaje que dice dónde asignarlo |

### Concurrencia y sobrecupo

| Caso | Resultado |
|---|---|
| Sobrecupo sin justificar | 400 |
| Sobrecupo con justificación | 200 |
| Cancelar con sello caducado | **409** · «Otro usuario modificó esta cita mientras la tenía abierta.» |
| Cancelar con sello correcto | 200 · motivo guardado |

---

## Lo que la agenda todavía no hace

Nada de esto está roto: sencillamente no existe.

- **Lista de espera.** No hay tabla ni endpoint. Hoy, si no hay cupo, no queda
  registro de que el paciente lo pidió. Es la ausencia más notoria para una IPS
  con demanda alta.
- **Citas recurrentes.** No se puede programar una serie (controles mensuales,
  ciclos de fisioterapia); hay que crear cada cita a mano.
- **Recordatorios al paciente.** El canal preferido se captura al registrarlo,
  pero nada lo usa. Sin recordatorio, la inasistencia no baja.
- **Cierre automático de inasistencia.** `no-show` se marca a mano; ninguna
  tarea marca las citas que pasaron sin llegada.
- **Primera vez / control.** El RIPS distingue consulta de primera vez y de
  control, y `appointment` no guarda esa distinción.
- **Prioridad o triage en la cita.** No hay campo; toda cita pesa igual.
- **Cancelación por el paciente.** Solo cancela el personal; no hay portal.
- **Indicadores de oportunidad.** No se calcula el tiempo entre solicitud y
  atención, que es justo lo que audita el ministerio.

Y el detalle menor detectado de paso: `previewExceptionImpact` acepta tipos de
excepción que `createException` rechaza (`block` frente a
`holiday`/`vacation`/`training`/…). Se puede previsualizar un bloqueo que luego
no se deja crear.

---

## Verificación

| Comprobación | Resultado |
|---|---|
| Tests | **450 pass, 0 fail** (antes 432) |
| `biome check` sobre los archivos tocados | Limpio |
| `tsc --noEmit` en `packages/api` y `apps/web` | Limpio |
| `vite build` | Correcto, 13.07 s |
| Permisos | 28 → **29** (`scheduling.overbook`) |

**Datos creados en las pruebas:** paciente `821d41b7…` (Marta Quiroga), cita
`8b1984cc…` atendida y cerrada, y cita de sobrecupo `f46ef923…` cancelada. Son
registros coherentes, pero nacieron probando.
