# Series de citas, tipo de consulta, tarea diaria y política en la liberación

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-agenda-admision` |
| Tests | 573 (antes 537) |
| Migración | `0002_appointment_visit_type_and_series` |

Los cuatro pendientes que quedaban sin contar las notificaciones.

---

## Primero: la migración salió por el camino correcto

Este trabajo necesitaba tres columnas nuevas en `appointment`. Es la primera
vez que se usa el flujo normal desde que se reparó la línea base, y funcionó:

```
ALTER TABLE `appointment` ADD `visit_type` text;
ALTER TABLE `appointment` ADD `series_id` text;
ALTER TABLE `appointment` ADD `series_index` integer;
```

Un delta mínimo y correcto, aplicado con `drizzle-kit migrate`. Antes de la
reparación esto habría producido `CREATE TABLE` de tablas existentes. **Ese
arreglo ya está pagando.**

---

## 1. Series de citas

**El problema.** Un ciclo de fisioterapia o un control mensual se agendaban cita
por cita. Además del trabajo repetido, se perdía la relación entre ellas: nadie
veía la serie completa, y si el paciente abandonaba a la tercera sesión quedaban
citas sueltas ocupando cupos.

**Cómo funciona.** `packages/api/src/scheduling/recurrence.ts` calcula las
fechas objetivo; el router busca cupos y reserva.

Cinco cadencias: semanal, cada 15 días, mensual, cada 2 meses y trimestral.
Máximo 12 ocurrencias.

Tres decisiones que importan:

- **Los meses no desbordan.** `setMonth` haría que el 31 de enero más un mes
  cayera el 3 de marzo, y el paciente aparecería citado un día que no eligió
  nadie. Un control iniciado un día 31 cae el 28 —o el 29 en bisiesto—.
- **No se busca en días vecinos.** Si el 15 no hay agenda, mover la sesión al 16
  sin decírselo a nadie rompe la cadencia que pidió el profesional. Se muestra
  el hueco y decide una persona.
- **Dentro del día se elige el cupo más cercano a la hora pedida**, y un mismo
  cupo nunca se asigna dos veces.

`previewSeries` enseña la serie **antes** de tocar la agenda. `bookSeries`
reserva todo en una transacción — media serie sería peor que ninguna — y todas
las citas comparten `seriesId` con su `seriesIndex`.

**Verificado:**

| Caso | Resultado |
|---|---|
| Semanal ×4 con agenda suficiente | **4 citas**, «todas con cupo disponible» |
| Semanal ×4 con la parrilla terminando antes | «1 de 4 citas tienen cupo. Las otras 3 habrá que agendarlas aparte» |
| Mensual ×3 | 2 de 3 — el tercero cae **sábado** y la parrilla es de lunes a viernes |
| Reserva real | 4 citas `#1…#4`, mismo `seriesId` |

De paso, extender la parrilla de ese profesional a diciembre generó **1.088
cupos nuevos conservando las 8 citas ya agendadas**, usando el cambio de horario
del trabajo anterior.

---

## 2. Primera vez o control

**Por qué importa.** En Colombia la consulta de primera vez y la de control se
facturan con **CUPS distintos**. Ponerlo mal desvía el RIPS y la factura.
`appointment` no lo guardaba y quien documentaba tenía que reconstruirlo de
memoria.

**Un matiz que conviene tener claro:** el catálogo
`RIPSFinalidadConsultaVersion2` describe el **propósito** de la consulta
(diagnóstico, tratamiento, rehabilitación…), **no** si el paciente ya había
venido. La primera vez frente al control se expresa en el código CUPS. Este
campo no reemplaza ese código: le da al facturador el dato para elegirlo bien.

`scheduling.suggestVisitType` lo deduce del historial en esa especialidad, con
una ventana de **12 meses** configurable: quien no se atiende por dermatología
desde hace tres años llega sin historia clínica útil y la consulta se hace
entera.

Es una **sugerencia**, no una imposición. Hay remisiones que son primera vez
aunque el paciente viniera el mes pasado, y el historial no las ve.

**Verificado:** un paciente con atención de este mes en esa especialidad →
*control*, «ya se atendió este mes»; sin historial en la especialidad →
*primera vez*; reservar con `visitType: "first_time"` lo persiste.

**Limitación honesta:** las atenciones que no vienen de un cupo de agenda no
tienen especialidad registrada, y se ignoran en vez de adivinar. Con un CUPS de
por medio, adivinar sale más caro que preguntar.

---

## 3. La tarea diaria de inasistencias

`closeNoShows` era idempotente pero había que acordarse de pulsarlo **sede por
sede**. Ahora hay `packages/api/src/jobs/close-no-shows.ts`
(`bun run job:close-no-shows`), que recorre **todas** las sedes.

**No se metió un scheduler dentro del servidor a propósito:** con varias
instancias, cada una lanzaría el suyo y el trabajo se duplicaría. El job está
pensado para cron, el Programador de tareas de Windows o un job del proveedor.

```bash
bun run job:close-no-shows                    # simulación
bun run job:close-no-shows -- --apply         # marca de verdad
bun run job:close-no-shows -- --apply --days 3
```

**Verificado con una cita real de ayer:**

```
Simulación   → 1 revisada, 1 para marcar · «2026-08-29 20:04 · Pedro Antonio Díaz · Hospital Guillermo Kaelin de la Fuente»
                Simulación: no se modificó nada.
Ejecución    → 1 cita marcada como inasistencia.
Segunda vez  → 0 para marcar. Nada que marcar.
```

Idempotente: se puede programar sin miedo a solapes.

---

## 4. La política, también al liberar desde el Maestro de Agenda

**Hallazgo.** `releaseSlot` —la liberación desde el Maestro de Agenda—
republicaba el cupo **siempre**, saltándose la política de antelación. Era el
mismo fallo que se había corregido en la cancelación, sobreviviendo por la
puerta de al lado.

Se extrajo el resolutor a `packages/api/src/scheduling/resolve-slot-release.ts`
y ahora **los dos caminos usan exactamente la misma decisión**, en vez de tener
dos copias que se pueden desincronizar.

**Verificado:**

| Caso | Resultado |
|---|---|
| Liberar un cupo a 1.862 h | **Republicado** |
| Liberar un cupo a 29 min | **Retirado** · «faltan 29 min y la sede exige al menos 2 h» |

---

## Verificación global

| Comprobación | Resultado |
|---|---|
| Tests | **573 pass, 0 fail** (antes 537) |
| Tests nuevos de lógica pura | 36 en `recurrence` y `visit-type` |
| `biome check` sobre los 27 archivos del área | Limpio |
| `tsc --noEmit` en `packages/api`, `packages/db` y `apps/web` | Limpio |
| `vite build` | Correcto |
| `drizzle-kit migrate` | Aplicada, 3 migraciones registradas |

---

## Lo que queda

- **Notificaciones al paciente.** Es lo único grande que sigue abierto, y usted
  ya dijo que se deja para después. Recordatorio de cita, aviso de cambio de
  horario y llamada desde la lista de espera comparten el mismo canal
  inexistente.
- **Interfaz de series y de tipo de consulta.** El backend está completo y
  probado; falta llevarlo a la pantalla de Agendar — un selector de cadencia con
  vista previa, y la sugerencia de primera vez/control con opción de corregirla.
- **Ver y cancelar una serie completa** desde la ficha del paciente. El
  `seriesId` ya lo permite; falta la pantalla.
