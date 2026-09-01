# Interfaz de series, tipo de consulta y avisos al paciente

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-agenda-admision` |
| Tests | 606 (antes 573) |
| Migración | `0003_notification_outbox` |

Lo último que quedaba: llevar a la pantalla lo que ya existía en el backend, y
construir el subsistema de avisos.

---

## 1. Series y tipo de consulta, ya en la pantalla

El backend de series y de primera vez/control estaba completo y probado, pero
solo lo podía usar quien llamara al API. Ahora está en **Agendar (admisión)**,
dentro de «Observaciones de la cita».

### Tipo de consulta

Un selector con la **sugerencia del sistema y el motivo por el que la dedujo**:
*«El paciente no tiene atenciones previas registradas en esta especialidad»*.
Si quien agenda la cambia, el aviso pasa a ámbar y recuerda qué sugería el
sistema — sin bloquear: hay remisiones que son primera vez aunque el paciente
viniera el mes pasado.

Debajo, la razón por la que importa: *«Primera vez y control se facturan con
CUPS distintos»*. Quien agenda no tiene por qué saberlo de memoria.

### Series

Una casilla «Repetir esta cita» que despliega cadencia y número de sesiones, y
**una vista previa obligatoria** con cada fecha marcada en verde o ámbar.

La vista previa no es un adorno: una serie puede caer en días sin agenda —un
control mensual que aterriza en sábado, un ciclo que se sale de la vigencia de
la parrilla— y quien agenda tiene que verlo **antes de prometerle nada al
paciente**. Si falta alguna, se dice explícitamente que no se moverán a otro
día porque eso rompería la cadencia.

Mientras no haya cupo elegido, el bloque explica qué falta en vez de quedarse
mudo: *«Elija primero el cupo de la primera cita: la serie se calcula a partir
de su día y hora»*.

---

## 2. Avisos al paciente

### La decisión honesta

**No hay proveedor de SMS ni de correo en este proyecto.** Eso condicionó todo
el diseño, y no se disimula en ninguna capa:

- El despachador **no marca «enviado» sin transporte**. Sería mentir en un
  registro que después alguien va a auditar.
- La pantalla lo dice en un aviso permanente arriba del todo.
- El aviso queda **redactado y con destinatario**, así que el mostrador puede
  leerlo y llamar. Buena parte de las IPS opera exactamente así.

El resultado es útil hoy y no hay que rehacerlo mañana: cuando se conecte un
proveedor, se implementa `Transport`, se registra en `resolveTransport` y esta
misma bandeja pasa a despacharse sola.

### Cómo funciona

Tabla `notification` (patrón outbox) con el mensaje **ya renderizado**. Guardar
el texto y no solo la plantilla es deliberado: si mañana cambia la redacción, lo
que se le dijo al paciente en su momento sigue siendo lo que dice esa fila.

Cuatro tipos: recordatorio, cancelación, cambio de horario y cupo disponible.

**Enganchado al ciclo real:**

| Cuándo | Qué pasa |
|---|---|
| Se agenda una cita | Se programa el recordatorio **24 h antes** |
| Se agenda para dentro de 2 h | El recordatorio sale de inmediato, no se programa para un instante ya pasado |
| Se cancela la cita | El recordatorio se **anula** y se genera el aviso de cancelación |

Encolar **nunca tumba la operación que lo originó**: si el aviso falla, la cita
igual quedó agendada y el paciente igual tiene su cupo.

### El canal

Celular → SMS. Sin celular, correo. **Sin ninguno de los dos, llamada** — no
`null`. Un paciente sin datos no debe desaparecer silenciosamente de la lista:
alguien tiene que marcarle.

El destinatario se muestra **enmascarado** (`••• ••• 4567`). Verlo completo es
una acción aparte y **auditada**: exponer un dato de contacto debe quedar
registrado, no colarse en cada listado.

### Dos fallos de redacción que salieron probando

Ambos aparecieron al leer el mensaje real en pantalla, no en los tests:

1. **«su cita de con Dr. Peña».** Una cita cancelada ya no tiene cupo del que
   leer la especialidad, y la plantilla anteponía un «de» fijo. La preposición
   se movió dentro del generador de la frase, que ahora la omite cuando no
   aplica.
2. **«a las 08:00 a. m.. Si no puede…».** `Intl` cierra «a. m.» con punto y la
   frase añadía el suyo. Recortarlo daba el resultado contrario, «a. m» sin
   cerrar. Se pasó a **reloj de 24 horas**, que además no admite confusión entre
   las 8 de la mañana y las 8 de la noche — justo el error que hace perder una
   cita.

### Verificado de punta a punta

| Paso | Resultado |
|---|---|
| Agendar | Recordatorio programado el 6-dic para la cita del 7-dic |
| Texto generado | *«Hola Marta, le recordamos su cita de Medicina General con Dr. Andrés Peña en Hospital Guillermo Kaelin de la Fuente el lunes, 7 de diciembre de 2026 a las 08:00. Si no puede asistir, avísenos…»* |
| Cancelar | Recordatorio **anulado** + aviso de cancelación creado |
| Texto tras el arreglo | *«su cita con Dr. Andrés Peña … a las 08:00 fue cancelada»* — sin «de con», sin punto doble |
| Pantalla | Contadores correctos, «Ver contacto» y «Marcar avisado» funcionando |
| Marcar avisado | Contador de atendidos pasa a 1 |
| Despachador sin transporte | *«Sin transporte configurado: los avisos quedan pendientes para llamada»* — **0 marcados como enviados** |

---

## Verificación global

| Comprobación | Resultado |
|---|---|
| Tests | **606 pass, 0 fail** (antes 573) |
| Tests nuevos | 33 en `notifications/templates` y `schedule-rules` |
| `biome check` sobre los 52 archivos del área | Limpio |
| `tsc --noEmit` en `packages/api`, `packages/db` y `apps/web` | Limpio |
| `vite build` | Correcto |
| `drizzle-kit generate` | «No schema changes» |

---

## Lo que sigue faltando

- **Conectar un proveedor real** de SMS o correo. La costura está lista
  (`Transport` + `resolveTransport`) y documentada; falta la decisión comercial
  y las credenciales.
- **Programar los dos jobs.** `close-no-shows` y `dispatch-notifications` son
  idempotentes y se pueden lanzar a mano; falta la tarea del sistema que los
  dispare.
- **Ver y cancelar una serie completa** desde la ficha del paciente. El
  `seriesId` ya lo permite; falta la pantalla.
- **Aviso de cambio de horario.** La plantilla existe y está probada, pero
  `applyScheduleChange` todavía no la encola cuando deja citas fuera.
