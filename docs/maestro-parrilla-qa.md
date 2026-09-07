# Editor de parrilla en la línea actual — auditoría QA

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-parrilla-en-linea-actual` |
| Base | `feat/discharge-triage-pharmacy` + `feat/maestro-parrilla-admin` |
| Tests | 977 (antes 963) |

El editor visual del maestro de agenda existía pero **no funcionaba contra la
base de datos actual**. Este documento recoge por qué, cómo se resolvió, y los
cuatro defectos que salieron al probarlo a fondo.

---

## 1. Por qué no se veía

El editor vivía en cuatro archivos —`parrilla-editor.tsx`, `parrilla-grid.tsx`,
`parrilla-deactivate-dialog.tsx` y un `maestro.tsx` de 1.168 líneas— pero solo
en las ramas `feat/maestro-parrilla-admin`, `integracion`,
`fix/deactivation-plan-coverage` y `verify/pr15`.

**Ninguna de esas cuatro tenía el esquema actual.** Al abrir el calendario
maestro daba *Internal server error*:

```
facilities.listPractitioners → 500
  el código pide:  rethus_number
  la base tiene:   professional_college, professional_registry_number
```

Revisé **las 56 tablas**: era el único desajuste que rompía, pero tumbaba la
pantalla entera. La causa: el editor es anterior a la canonización peruana. La
base fue migrada por la línea Perú (18 migraciones); el editor se quedó en la
línea RETHUS (5).

**Resuelto** con un merge sobre la línea actual. Un solo conflicto, en
`maestro.tsx`: la línea actual había añadido vista de día y el editor había
reescrito el render entero. Se conservó la estructura del editor —que es el
diseño— y se repuso encima el selector **Día / Semana**, que el merge perdía.

---

## 2. El editor contra el diseño

Comparados los 27 elementos del mockup. **Implementados 23:**

«Aplicar cambios a» con las tres opciones y la nota *«las semanas anteriores
conservarán su configuración»*, vigencia desde/hasta, días de la semana,
bloques horarios con «Añadir bloque», duración y descanso, cupos por día,
**«Impacto de los cambios»** con «Revisar citas afectadas» y *«no se moverán ni
cancelarán automáticamente»*, «Revisar cambios», «Parrilla vigente»,
«Excepciones próximas», «Ver agenda del día», «Agregar jornada», «Vista previa»,
«Fuera de jornada», ocupación, cupos disponibles, citas agendadas e imprimir.
Más el selector Día/Semana repuesto.

**Faltan 4, todos cosméticos o menores:** los turnos se llaman «Turno 1/2» en
vez de «Turno mañana/tarde», no está el toggle «Permitir sobrecupo» en este
panel —sí existe en Disponibilidad—, ni «Más acciones», ni «Copiar semana».

Verificado en pantalla con datos reales: el bloque de impacto calcula en vivo
(*«2 citas ya agendadas dentro del periodo»*) sobre una parrilla de 302 cupos.

---

## 3. Los cuatro defectos encontrados

### 3.1 Ventana de aplicación invertida — silenciosa

Pedir un cambio «desde el 20 hasta el 10» devolvía **200** y *«0 cupos»*. No
fallaba: no hacía nada, y la pantalla decía que no había nada que hacer. Quien
lo pidiera creería que aplicó.

**Arreglado:** `assertValidChangeWindow` → **400** *«La fecha final de la
ventana debe ser posterior a la inicial.»*

### 3.2 Cita más larga que el turno — vaciaba la parrilla

Un turno de una hora con citas de 480 minutos devolvía **200**, generaba **0
cupos** y retiraba los 1.090 existentes. La parrilla se vaciaba en silencio y
quien la editaba creía haberla guardado bien.

**Arreglado:** **400** *«Turno 1: dura 60 min y no cabe una cita de 480 min.
Alargue el turno o acorte la cita.»*

### 3.3 El calendario anual no cabía

Las clínicas publican calendario anual. El tope de 5.000 cupos lo impedía en
escenarios normales:

| Escenario | Antes | Ahora |
|---|---|---|
| Anual · L-V · 8 h · citas de 30 min | 3.680 ✓ | ✓ |
| Anual · L-V · 8 h · **citas de 20 min** | **rechazado** | **6.000 ✓** |
| Semestral · L-D · jornada de 14 h | **rechazado** | ✓ |

**Arreglado:** tope de 5.000 → **20.000**, que cubre un año completo con
jornada larga y citas cortas, y sigue frenando una configuración absurda antes
de escribir cientos de miles de filas.

### 3.4 Dos parrillas del mismo médico a la misma hora

Se podían crear **dos parrillas idénticas** del mismo profesional, misma sede,
mismas fechas y mismo horario. Resultado: dos cupos simultáneos para una sola
persona, dos pacientes citados a las 09:00 con el mismo médico, y nadie se
entera hasta que llegan los dos.

**Arreglado:** módulo `schedule-overlap.ts` con 14 pruebas. El solape se mide en
**tres dimensiones a la vez** —rango de fechas, día de la semana y franja
horaria— y solo bloquea si coinciden las tres:

| Caso | Resultado |
|---|---|
| Parrilla idéntica | **409** nombrando la que choca |
| Martes vs. jueves, misma hora y mes | permitido |
| Mañana vs. tarde, mismas fechas | permitido |
| Turnos consecutivos (08–12 y 12–16) | permitido — el fin es exclusivo |
| Solape parcial de una hora | **409** |

---

## 4. Validaciones que ya estaban bien

Probadas y correctas antes de tocar nada:

| Caso | Respuesta |
|---|---|
| Turno con fin antes del inicio | 400 *«Turno 1: la hora final debe ser posterior a la inicial»* |
| Dos turnos solapados en la misma parrilla | 400 *«Los bloques "Turno 1" y "Turno 2" se solapan»* |
| Vigencia invertida | 400 *«La fecha final debe ser igual o posterior a la inicial»* |
| Sin días de la semana | 400 |
| Recorte que deja citas fuera | 409 nombrando pacientes |
| Profesional sin rol vigente en la sede | 400 con dónde asignarlo |

Y el alcance del cambio funciona de verdad — tres resultados distintos sobre la
misma parrilla:

| Alcance | Cupos retirados | Citas afectadas |
|---|---|---|
| Toda la vigencia | 922 | 2 |
| Solo esa semana | 174 | 2 |
| Desde el 20 de septiembre | 594 | **0** |

---

## 5. Verificación

| Comprobación | Resultado |
|---|---|
| Tests | **977 pass, 0 fail** (antes 963) |
| Pruebas nuevas | 14 en `schedule-overlap` |
| `biome check` sobre lo tocado | Limpio |
| `tsc --noEmit` en `packages/api` y `apps/web` | Limpio |
| `bun run build` | Correcto |
| Calendario maestro en pantalla | Sin errores; editor operativo con datos reales |

---

## 6. Lo que sigue faltando para un HIS profesional

Ninguno de estos es un defecto de lo construido; son piezas que no existen.

- **Feriados nacionales precargados.** Hoy cada feriado se bloquea a mano.
  Perú tiene ~12 al año y Colombia ~18; un HIS profesional los trae y los aplica
  a todas las parrillas de una vez.
- **Bloqueos recurrentes.** «Reunión clínica todos los viernes de 15:00 a 16:00»
  hay que crearla semana a semana: las excepciones son de una sola vez.
- **Vista de mes y de lista.** El mockup las muestra; solo están Día y Semana.
- **Copiar semana.** En el diseño, no implementado.
- **Cupos reservados por tipo.** Un HIS suele reservar una parte de la agenda
  para primera vez y otra para control. El campo `visitType` existe en la cita,
  pero la parrilla no reserva cuota por tipo.
- **Agenda por recurso.** Se filtra por consultorio, pero el consultorio no
  tiene agenda propia ni se detecta que dos médicos lo ocupen a la vez — el
  solape que ahora se valida es por profesional, no por sala.
