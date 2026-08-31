# Lista de espera, inasistencia automática e indicadores de oportunidad

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-agenda-admision` |
| Tests | 537 (antes 494) |
| Lógica pura | `packages/api/src/scheduling/waitlist.ts`, `opportunity.ts`, `no-show.ts` |

Las tres piezas que quedaban abiertas del módulo de agenda, más el detalle de la
vista previa de bloqueos.

---

## 1. Lista de espera

**El problema.** Cuando la agenda estaba llena, el paciente colgaba y **no
quedaba ningún rastro** de que había pedido la consulta. Se perdían dos cosas a
la vez: la demanda real —que es lo que una IPS necesita para dimensionar su
oferta— y la lista de a quién llamar cuando se libera un hueco.

Esto pesaba especialmente desde el trabajo anterior: cuando una cita se cancela
demasiado cerca, la política retira el cupo porque publicarlo sería prometer una
consulta que nadie va a alcanzar a pedir. El sistema **sabía** que había un
hueco y no tenía a quién ofrecérselo.

**Qué se construyó.**

Tabla `appointment_waitlist` con lo que el paciente pide (sede, especialidad,
profesional concreto o cualquiera, modalidad, prioridad, motivo) y **la ventana
en la que puede asistir**. `requested_at` es además el origen del indicador de
oportunidad.

Router `waitlist` con seis procedimientos:

| Procedimiento | Permiso | Para qué |
|---|---|---|
| `add` | `patients.write` | Inscribe. Rechaza duplicados en la misma sede |
| `list` | `patients.read` | La cola con estadísticas |
| `candidatesForSlot` | `patients.read` | **A quién llamar** para un cupo concreto |
| `bookFromWaitlist` | `patients.write` | Agenda y cierra la solicitud, en transacción |
| `resolve` | `patients.write` | Cierra sin cita (el paciente desistió) |
| `stats` | `patients.read` | Resumen de la cola |

### El orden de la cola

Primero la **prioridad clínica**; dentro de cada nivel, **quien lleva más tiempo
esperando**. Ese segundo criterio es lo que hace la lista defendible ante el
paciente y ante una auditoría: quien pidió antes, entra antes.

Una entrada encaja con un cupo solo si el cupo cumple **todo** lo que el
paciente pidió. Lo que dejó sin especificar no restringe: quien no eligió
profesional acepta cualquiera, quien no puso fechas acepta cualquier día.

**Verificado con tres pacientes reales:**

| Comprobación | Resultado |
|---|---|
| Inscribir tres pacientes | 200 cada uno |
| Inscribir al mismo dos veces | **409** · «ya está en la lista de espera de esta sede» |
| Orden de la cola | Pedro, Laura, Miguel (por llegada) |
| Candidatos para un cupo del 16-sep | **Laura (prioritaria) primero**, Pedro después |
| Miguel, con ventana desde el 1-dic | **Excluido** — el cupo cae fuera de su ventana |
| Agendar al primer candidato | 200 · cita creada con su motivo original |
| Repetir sobre la misma solicitud | **400** · «ya está cerrada» |
| Cola tras agendar | Pedro y Miguel |

### En la interfaz

Pantalla nueva **Lista de espera** (`/agenda/lista-espera`) con la cola por
orden de llegada, el resumen (en espera, prioritarias, espera media y más
larga), filtros por sede, prioridad y búsqueda libre. Una espera de 30 días o
más se marca en rojo.

Y el punto donde nace la demanda: en **Agendar (admisión)**, cuando la búsqueda
no devuelve cupos, aparece **«Anotar en lista de espera»** en el mismo sitio
donde antes solo decía que no había agenda. Ese era justo el momento en que la
petición se perdía.

---

## 2. Inasistencia automática

**El problema.** `no-show` se marcaba a mano. Se olvidaba, y entonces la agenda
de ayer quedaba llena de citas «programadas» que nunca ocurrieron — y el
indicador de inasistencia mentía. En la base había **22 citas pasadas sin
cerrar**.

**Qué se construyó.** `scheduling.closeNoShows`, sobre
`packages/api/src/scheduling/no-show.ts`. La regla es deliberadamente
conservadora:

- Solo `scheduled` y `confirmed`: la cita se dio y el paciente nunca se anunció.
- El margen (4 h por defecto, configurable) cuenta **desde que la cita
  termina**, no desde que empieza — protege al paciente que viene en camino.
- **Nunca** toca una cita con atención abierta. Si hay encuentro, el paciente
  estuvo, aunque nadie moviera la cita a «en sala»; marcarlo sería registrar un
  dato falso sobre alguien que sí fue atendido.
- Nunca toca `arrived`, `completed`, `cancelled` ni `no-show`.

`dryRun` permite ver qué se marcaría antes de tocar nada.

**Verificado sobre el 29 de julio:**

| Paso | Resultado |
|---|---|
| Simulación | 10 citas revisadas, **10 se marcarían**, 0 marcadas |
| Ejecución | **10 marcadas** |
| Segunda pasada | **0 marcadas** — idempotente |

---

## 3. Indicador de oportunidad

**El problema.** El dato existía y nadie lo calculaba: la cita guarda
`createdAt` —cuándo se pidió— y `scheduledAt` —para cuándo se dio—. La
oportunidad es la resta, y es lo que audita el ministerio.

**Qué se construyó.** `scheduling.opportunityReport`, sobre
`packages/api/src/scheduling/opportunity.ts`. Devuelve media, mediana,
**percentil 90** y máximo, global y por especialidad.

El p90 importa: la media esconde la cola. Se mide sobre la fecha **asignada**,
no sobre la atención efectiva, y se excluyen canceladas e inasistencias — la
oportunidad describe la capacidad de respuesta de la institución, y que un
paciente no venga no es demora de la IPS.

**Medido sobre datos reales:**

```
Global:  media 6,3 d · mediana 3 d · p90 22 d · máx 22 d  (n=14)
  Sin especialidad:  media 12,3 d · p90 22 d  (n=4)
  Medicina General:  media  3,9 d · p90  5 d  (n=10)
```

La mediana de 3 días frente a un p90 de 22 es exactamente el tipo de cola que la
media sola no deja ver.

---

## 4. Vista previa de bloqueos

`previewExceptionImpact` no recibía `exceptionType`, así que un tipo inválido no
se detectaba hasta pulsar «Crear». Ahora lo acepta y lo valida contra el mismo
catálogo que `createException`.

---

## Verificación global

| Comprobación | Resultado |
|---|---|
| Tests | **537 pass, 0 fail** (antes 494) |
| Tests nuevos de lógica pura | 43 en `waitlist`, `opportunity`, `no-show` |
| `biome check` sobre lo tocado | Limpio |
| `tsc --noEmit` en `packages/api`, `packages/db` y `apps/web` | Limpio |
| `vite build` | Correcto |
| Consola en carga limpia de la pantalla nueva | 0 errores |

---

## Lo que queda

- **Interfaz de las políticas.** `cancellation_lead_minutes` y
  `max_overbookings_per_day` siguen configurándose por base de datos. La
  pantalla de Disponibilidad debería exponerlas junto al interruptor de
  sobrecupo.
- **Ofrecer el cupo desde la agenda.** `candidatesForSlot` funciona y está
  probado, pero todavía no hay botón en la agenda que lo invoque al cancelar una
  cita. Hoy hay que entrar a la lista de espera.
- **Notificaciones al paciente.** Ni recordatorios, ni aviso cuando su horario
  cambia, ni llamada automática desde la lista de espera. El canal preferido se
  captura al registrar y nada lo usa.
- **Ejecución programada de `closeNoShows`.** El procedimiento existe y es
  idempotente, pero alguien tiene que invocarlo: falta la tarea diaria.
- **Citas recurrentes** y **primera vez / control**: sin cambios.
- **La línea base de migraciones sigue rota.** La tabla nueva se creó con
  `CREATE TABLE` explícito sobre la base de desarrollo, igual que las columnas
  anteriores. Repararla sigue siendo requisito antes de desplegar.
