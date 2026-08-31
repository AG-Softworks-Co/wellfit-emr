# Liberación de cupos, sobrecupo y cambio de horarios

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-agenda-admision` |
| Tests | 494 (antes 450) |
| Lógica pura | `packages/api/src/scheduling/` (3 módulos nuevos + tests) |

Tres capacidades que el módulo de agenda necesitaba y no tenía, más tres
hallazgos que salieron al construirlas.

---

## 1. El cupo vuelve a la agenda solo si alguien puede tomarlo

**Cómo estaba.** `appointments.cancel` liberaba el cupo **siempre**, sin mirar
nada. Una cita cancelada diez minutos antes volvía a publicarse como
disponible; una cita de ayer también. La agenda prometía consultas que nadie
iba a alcanzar: Admisión las ofrecía por teléfono y el paciente se presentaba a
una cita que en la práctica no existía.

**Cómo queda.** `packages/api/src/scheduling/slot-release.ts` decide entre
republicar el cupo o retirarlo. Se retira si:

| Condición | Motivo |
|---|---|
| La hora del cupo ya pasó | `already_started` |
| La parrilla está archivada | `schedule_inactive` |
| El profesional tiene la franja bloqueada | `practitioner_unavailable` |
| Falta menos de la antelación exigida | `too_close` |

La antelación es **configurable por parrilla** (`cancellation_lead_minutes`,
por defecto **120 minutos**). Una consulta que necesita preparación puede pedir
24 horas; una de control puede bajar a 30 minutos.

El cupo retirado pasa a estado `closed`, distinto de `blocked`: `blocked` es una
ausencia declarada del profesional, `closed` es un cupo que existió y ya no se
ofrece. En la interfaz se etiqueta **«Retirado»**.

La cancelación devuelve ahora un bloque `slotRelease` con la acción, el motivo,
los minutos que faltaban y un mensaje ya redactado, para que la pantalla diga
qué pasó en vez de callarse.

**Verificado contra el sistema:**

| Escenario | Resultado |
|---|---|
| Cancelar con 352 h de antelación | **Republicado** · el cupo reaparece como disponible |
| Cancelar con 39 min de antelación | **Retirado** · «faltan 39 min y la sede exige al menos 2 h» |
| El cupo retirado, ¿se sigue ofreciendo? | **No** — 0 cupos ofrecidos ese día |
| Cancelar un sobrecupo | Sin cupo que devolver, se dice explícitamente |

---

## 2. El sobrecupo tiene reglas, no es una puerta abierta

**Hallazgo: `allow_overbooking` era una bandera muerta.** Existía en la tabla
desde el principio, el Maestro de Agenda podía moverla desde Disponibilidad…
y **nadie la consultaba nunca**. Cerrar el sobrecupo de una parrilla no tenía
ningún efecto.

Tampoco se comprobaba si el profesional estaba de vacaciones —se podía abrir un
sobrecupo dentro de una ausencia— ni había ningún tope: un mostrador con presión
podía meter ocho pacientes en una mañana de seis.

**Cómo queda.** `packages/api/src/scheduling/overbooking-policy.ts` evalúa cinco
condiciones, de la más determinante a la más circunstancial:

| # | Se rechaza si… | Mensaje |
|---|---|---|
| 1 | El paciente ya tiene otra cita cruzada | Nunca se duplica al paciente |
| 2 | El profesional no tiene parrilla ese día | «Un sobrecupo se abre sobre una jornada existente, no sobre un día libre» |
| 3 | Una excepción cubre la franja | «Levante el bloqueo o elija otra hora» |
| 4 | La parrilla tiene el sobrecupo cerrado | «Si es una capacidad física, no debe ampliarse» |
| 5 | Se alcanzó el tope del día | «Lleva 2 de 2» |

El tope es configurable por parrilla (`max_overbookings_per_day`, por defecto
**2**). Un rechazo por política queda auditado con `resultCode: "denied"`.

**Verificado, los cinco escenarios:**

| Caso | Resultado |
|---|---|
| Primer y segundo sobrecupo del día | **200** cada uno |
| Tercero | **400** · «ya alcanzó el máximo… Lleva 2 de 2» |
| Sobre una franja de vacaciones | **400** · franja bloqueada |
| En un día sin agenda del profesional | **400** · no hay jornada |
| Paciente con cita cruzada | **409** · nunca se duplica |
| Con la parrilla de sobrecupo cerrada | **400** · la bandera por fin manda |

### Decisión sobre el valor por defecto

`allow_overbooking` estaba en `false` en **todas** las parrillas. Empezar a
exigirlo tal cual habría bloqueado el sobrecupo para todo el mundo — el mismo
fallo que se acababa de corregir. Como la bandera nunca se leyó, `false` no
significaba nada para nadie.

Se invirtió el valor por defecto a `true` y se migraron las parrillas
existentes: **excederse es posible, con justificación y con tope**, y el Maestro
de Agenda lo cierra en las parrillas cuya capacidad es física y no se negocia.
Migrar preserva el comportamiento observable exactamente.

---

## 3. Ya se puede cambiar el horario de un profesional

**Cómo estaba.** `updateSchedule` solo dejaba tocar `status`, `notes` y
`allowOverbooking`. **Las horas no se podían cambiar en absoluto.** La única vía
era borrar la parrilla y rehacerla, y borrar está prohibido si hay citas
agendadas: en la práctica, una parrilla con una sola cita quedaba **congelada
para siempre**.

**Cómo queda.** Dos procedimientos nuevos, sobre
`packages/api/src/scheduling/schedule-change.ts`:

- **`scheduling.previewScheduleChange`** — compara la parrilla vigente con la
  propuesta y separa tres grupos: cupos libres que sobran, cupos que faltan y
  **citas que quedarían fuera del nuevo horario**, con nombre del paciente y
  hora.
- **`scheduling.applyScheduleChange`** — aplica el cambio. Si alguna cita
  quedaría fuera, responde **409** nombrando a los pacientes y exige
  `acknowledgeOrphanedAppointments` para continuar. Mover el horario dejando
  pacientes colgados no puede ser el camino fácil.

Se pueden cambiar turnos, duración del cupo, buffer, días de la semana, rango de
fechas y modalidad.

**Una cita se conserva solo si el nuevo plan tiene un cupo que empieza a la
misma hora.** No se reencaja en el hueco de al lado a propósito: mover la cita
de un paciente sin avisarle es peor que decir que hay que reprogramarla.

**Verificado sobre una parrilla real con 7 citas agendadas:**

| Cambio | Resultado |
|---|---|
| Ampliar de 08:00–16:00 a 07:00–18:00 | **200** · 132 cupos nuevos, **7 citas conservadas**, 0 huérfanas |
| Los cupos nuevos, ¿son reservables? | Sí — la jornada pasa a 07:00–17:30, 30 cupos/día |
| Recortar a 08:00–09:00 sin confirmar | **409** · «deja fuera 6 citas (Laura Cristina Herrera, Diana Patricia Castro, Pedro Antonio Díaz)» |
| Volver a 08:00–16:00 | **200** · 132 cupos retirados, 7 citas conservadas |

---

## Sobre la migración

Las columnas nuevas (`cancellation_lead_minutes`, `max_overbookings_per_day`)
se aplicaron con `ALTER TABLE` explícito sobre la base de desarrollo.

**Hallazgo que hay que resolver antes de cualquier despliegue:** el snapshot de
drizzle está desincronizado del esquema real. Al generar la migración, produjo
`CREATE TABLE` para `availability_schedule`, `availability_slot` y
`schedule_exception` — tablas que **ya existen**. Se crearon en su día con
`db:push`, sin pasar por una migración, así que el historial no las conoce.
Aplicar esa migración contra un entorno real fallaría.

Se descartó la migración generada para no dejar un artefacto engañoso en el
repositorio. **Reparar la línea base de migraciones es trabajo aparte y es
requisito para desplegar.**

---

## Verificación global

| Comprobación | Resultado |
|---|---|
| Tests | **494 pass, 0 fail** (antes 450) |
| Tests nuevos de lógica pura | 66 en `slot-release`, `overbooking-policy`, `schedule-change` |
| `biome check` sobre lo tocado | Limpio |
| `tsc --noEmit` en `packages/api` y `apps/web` | Limpio |
| `vite build` | Correcto |

---

## Lo que sigue faltando en agenda

- **Lista de espera.** Sigue sin existir. Ahora pesa más: cuando un cupo se
  retira por cercanía, el sistema sabe que hay un hueco que no puede ofrecer al
  público — pero no tiene a quién llamar. La lista de espera es la pieza que
  cierra ese círculo.
- **Notificar al paciente cuando su cupo se retira o su horario cambia.** Hoy
  `applyScheduleChange` puede dejar citas fuera y el aviso al paciente es
  manual.
- **Citas recurrentes**, **cierre automático de inasistencia**, **primera vez /
  control** e **indicadores de oportunidad**: sin cambios respecto al informe
  anterior.
- `previewExceptionImpact` sigue aceptando tipos de excepción que
  `createException` rechaza.
- Las políticas nuevas **no tienen todavía interfaz**: `cancellation_lead_minutes`
  y `max_overbookings_per_day` se configuran por base de datos. La pantalla de
  Disponibilidad debería exponerlas junto al interruptor de sobrecupo.
