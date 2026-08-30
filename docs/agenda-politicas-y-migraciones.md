# Políticas visibles, ofrecer el cupo y línea base de migraciones

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-agenda-admision` |
| Tests | 537, 0 fallos |

Las tres cosas que quedaban abiertas: el riesgo de despliegue, y las dos
interfaces sin las que el trabajo anterior no llegaba al mostrador.

---

## 1. La línea base de migraciones, reparada

**El riesgo.** Las tablas de agenda se crearon en su día con `db:push`, que
escribe en la base pero no deja constancia en el historial. El resultado: el
snapshot de drizzle no las conocía. Al generar una migración producía
`CREATE TABLE` de tablas **que ya existían**, y aplicarla contra un entorno real
habría fallado. Sólo había una migración registrada de las que debían estar.

**La reparación.**

1. Se generó `0001_scheduling_baseline.sql` con lo que el historial ignoraba:
   `availability_schedule`, `availability_slot`, `schedule_exception` y
   `appointment_waitlist`, con sus 14 índices. **Puramente aditiva** — cero
   `DROP`, cero `ALTER`. Sobre una base nueva, `0000` + `0001` producen el
   esquema correcto.
2. En un entorno que ya tiene esas tablas hay que registrarla **sin
   ejecutarla**. Para eso está `packages/db/src/baseline-migrations.ts`
   (`bun run db:baseline`): calcula el hash igual que drizzle —sha256 del
   archivo completo, verificado contra el registro existente— y lo inserta.

El script **se niega a actuar** si a la base le faltan esas tablas: ahí no hay
que dar una línea base, hay que aplicar las migraciones de verdad. Sin esa
comprobación, ejecutarlo en el sitio equivocado dejaría el historial mintiendo.

**Comprobado:** tras la reparación, `drizzle-kit generate` responde
**«No schema changes, nothing to migrate»**. El snapshot vuelve a ser la
verdad, y la próxima migración será un delta correcto.

---

## 2. Las políticas, visibles y editables

Hasta ahora `cancellation_lead_minutes` y `max_overbookings_per_day` sólo se
podían cambiar con un `UPDATE` a mano. El Maestro de Agenda no las veía.

**Componente nuevo** `schedule-policy-fields.tsx`, dentro del formulario de
Disponibilidad, con dos decisiones:

| Control | Qué decide |
|---|---|
| **Antelación para reasignar un cupo cancelado** | 30 min a 48 h. Por debajo de ese margen el cupo se retira en vez de publicarse |
| **Sobrecupos permitidos** | Ninguno a 5 por día |

Tres decisiones de diseño que importan:

- **Se elige en el idioma del mostrador**, no en minutos sueltos: «2 horas», no
  «120». Quien configura una agenda piensa en horas.
- **Cada opción dice su consecuencia**, no sólo su nombre: «Admisión podrá abrir
  hasta 2 citas extra por día, siempre con justificación escrita».
- **«Ninguno» y «sobrecupo cerrado» son la misma decisión.** Eran dos campos que
  podían contradecirse; al elegir «Ninguno» se cierran los dos a la vez, y no
  queda forma de dejar la parrilla en un estado incoherente.

Cada parrilla ya creada muestra su política en una línea:
*«Reasigna con 24 horas · sin sobrecupo»*.

**Verificado de punta a punta:** crear con antelación 24 h y sobrecupo cerrado →
se guarda `1440 / 0 / false`; se lee en la ficha; editar a 1 h y 3 por día →
`60 / 3 / true`; borrar → 12 cupos retirados.

---

## 3. Ofrecer el cupo al cancelar

Ésta es la pieza que faltaba para que la lista de espera sirviera de algo.
`candidatesForSlot` existía y estaba probado, pero **nadie lo invocaba**: había
que entrar a la lista de espera y adivinar qué cupo se había liberado.

**Ahora**, al cancelar una cita desde la agenda aparece un diálogo que dice:

1. **Qué pasó con el cupo**, con el mensaje que redacta el servidor — el único
   que sabe si volvió a la agenda o se retiró, y por qué. En verde si se
   republicó, en ámbar si se retiró.
2. **A quién se le puede ofrecer**, numerado en el orden en que hay que llamar,
   con la prioridad marcada y los días que lleva esperando cada uno.
3. Un botón **Agendar** por candidato, que crea la cita y cierra su solicitud en
   la misma transacción.

Se corrigió además un mensaje que había quedado mintiendo: el toast decía
siempre «Cita cancelada y cupo liberado», incluso cuando la política acababa de
retirar el cupo. Ahora muestra lo que de verdad pasó.

**Un cupo retirado sigue sin publicarse.** Ofrecerlo por teléfono a alguien que
ya dijo que puede venir es distinto de anunciarlo al público: eso es
exactamente lo que este diálogo permite y la agenda no.

**Verificado en la interfaz**, cancelando una cita real:

```
La cita se canceló y el cupo volvió a quedar disponible: faltan 399 h 19 min.

Lista de espera — en el orden en que hay que llamar.
  1  Pedro Antonio Díaz
     Control de hipertensión · esperando desde hoy      [Agendar]
```

Al pulsar «Agendar»: *«Paciente agendado. Llevaba 0 días esperando.»*, la cola
baja de 2 a 1 y el diálogo se cierra solo.

---

## 4. Cerrar inasistencias desde la Agenda del día

`closeNoShows` era idempotente y no lo invocaba nadie. Ahora hay un botón
**«Cerrar inasistencias»** en la cabecera de la Agenda del día, con confirmación
que explica exactamente qué se va a tocar y qué no: *«Las que tienen atención
abierta no se tocan»*.

Sólo visible con `patients.write`, y deshabilitado hasta elegir sede.

---

## Verificación global

| Comprobación | Resultado |
|---|---|
| Tests | **537 pass, 0 fail** |
| `biome check` sobre los 30 archivos del área | Limpio |
| `tsc --noEmit` en `packages/api`, `packages/db` y `apps/web` | Limpio |
| `vite build` | Correcto |
| `drizzle-kit generate` tras la reparación | «No schema changes» |

---

## Lo que sigue faltando

- **Notificaciones al paciente.** Sigue sin existir el canal: ni recordatorio de
  cita, ni aviso cuando su horario cambia, ni mensaje automático desde la lista
  de espera. El canal preferido se captura al registrar al paciente y nada lo
  usa. Es lo que más rinde de lo que queda, y es un subsistema, no un botón.
- **Ejecución programada de `closeNoShows`.** Ya se puede lanzar a mano; falta
  la tarea diaria que lo dispare sin que nadie se acuerde.
- **Citas recurrentes** y **primera vez / control**: sin cambios. Lo segundo
  requiere columna en `appointment` y afecta al RIPS.
- **Ofrecer el cupo también al liberar desde el Maestro de Agenda.** El diálogo
  hoy vive en la cancelación de la agenda; `releaseSlot` no lo abre.
