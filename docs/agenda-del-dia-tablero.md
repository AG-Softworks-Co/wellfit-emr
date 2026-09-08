# La agenda del día, girada

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-parrilla-en-linea-actual` |
| Endpoint | `scheduling.dayBoard` |
| Pruebas | 1.052 unitarias · 222 comprobaciones E2E |

La agenda del día se leía como una lista: una cita detrás de otra, ordenadas
por hora. Sirve para **trabajar una cita** —confirmar, marcar llegada, abrir la
atención—, que es lo que hace admisión.

Pero deja sin responder las dos preguntas que se hacen todos los días:

- **«¿Quién tiene hueco hoy a las once?»**, con el paciente delante.
- **«¿Cómo va la sede?»**, delante del jefe de servicio.

Las dos se contestan mirando a **todos los profesionales a la vez**, y para eso
hay que girar la agenda: las horas en las filas, las personas en las columnas.

---

## 1. Tres lecturas del mismo día

La pantalla no cambió de sitio —sigue en **Agenda del día**— y ganó un
conmutador de tres posiciones:

| Vista | Para qué |
|---|---|
| **Día** | La lista de siempre, con el detalle de la cita y su ciclo de vida |
| **Profesionales** | La sede entera hora por hora: quién ocupa cada cupo |
| **Disponibilidad** | La misma rejilla al revés: dónde cabe alguien |

Las dos rejillas son **una sola pieza con dos variantes**, no dos componentes.
Duplicarlas habría hecho que un cambio de estado se arreglara en una y se
olvidara en la otra.

Los filtros valen para las tres: **sede, especialidad, profesional y
consultorio**, más la fecha.

---

## 2. Qué dice cada celda

En **Profesionales**, una celda ocupada trae el nombre del paciente y el color
del estado de su cita. La distinción importa: a media mañana hay que poder
separar al que ya está en la sala del que no ha llegado, porque **sobre el
segundo todavía se puede llamar por teléfono**.

En **Disponibilidad** la celda es un bloque de color, y pulsando un hueco libre
se va a agendar con la sede, la fecha, la hora, el profesional, la especialidad
y el cupo **ya precargados**.

### Descansar no es lo mismo que no trabajar

Una hora sin cupo puede ser dos cosas distintas, y la rejilla las separa:

- **Pausa** — dentro de la jornada del profesional: el almuerzo, un descanso.
  Sobre esto alguien puede decidir abrir un sobrecupo.
- **No disponible** — fuera de su jornada. No hay nada que hacer.

Pintarlas igual obliga a preguntárselo a un tercero.

### El estado desconocido no se ofrece

Un cupo solo se pinta libre si su estado es exactamente `available`. Cualquier
otro se pinta como bloqueado.

No es teórico: **el recorrido E2E encontró el defecto**. La tabla tiene más
estados que los cuatro previstos —`closed`, entre otros— y el `default`
optimista los daba por libres. El mostrador ofrecía un cupo y el servidor lo
rechazaba con *«el cupo ya no está disponible»* delante del paciente. Que un
estado nuevo se pinte bloqueado de más es un fallo visible; que se pinte libre
es una cita que no se puede dar.

---

## 3. La capacidad no es dato clínico

El **Maestro de Agenda** ve la rejilla completa de la sede —columnas, cupos,
cuáles están ocupados— **sin el nombre de ningún paciente**. Es la misma
separación de funciones que ya se defiende al reservar: publica capacidad, pero
quién la ocupa no es asunto suyo.

Por eso la rejilla se arma en el servidor y no pivotando en el navegador: el
nombre del paciente no vive en el cupo, hay que cruzar dos tablas, y quien no
tiene `patients.read` recibe la misma rejilla sin esa parte.

---

## 4. Los filtros viven en la URL

Desde que pulsar un hueco lleva a agendar, volver atrás devolvía la pantalla en
blanco: sede, día y vista se perdían y había que elegirlo todo otra vez.

Ahora el estado va en la dirección, así que volver atrás devuelve exactamente
lo que se estaba mirando — y la agenda de un día concreto se puede pasar por
chat como un enlace:

```
/agenda/admision?siteId=…&date=2026-09-05&view=profesionales
```

---

## 5. Lo que se reutiliza en vez de duplicar

Pulsar un hueco **no** abre un formulario propio: lleva al alta de admisión que
ya existe, que comprueba cruces, sugiere primera vez o control, permite
sobrecupo con justificación y emite el comprobante. Tener dos formularios sería
tener dos sitios donde arreglar la misma regla.

---

## 6. Comprobado

Recorrido E2E `agenda-day-board` — **15 comprobaciones** contra la pila
levantada, sin sustituir base ni sesión:

| Qué se defiende | Evidencia |
|---|---|
| La sede trae una columna por profesional, con especialidad y consultorio | 7 columnas · 26 franjas |
| **Cada columna tiene exactamente una celda por franja** | sin esto la rejilla se desalinea en silencio |
| Las franjas vienen ordenadas por reloj | 07:00 → 20:30 |
| Los recuentos cuadran con las celdas | 168 cupos |
| Filtrar por profesional deja una sola columna | 1 de 7 |
| Filtrar por especialidad deja solo esa especialidad | GINOBS: 1 de 7 |
| Una especialidad sin agenda devuelve rejilla vacía, no un error | — |
| **Reservar mueve la celda que le toca y ninguna otra** | 164 → 163 disponibles |
| El total no cambia: se movió un cupo, no se creó ninguno | 168 → 168 |
| **Cancelar sigue la política de liberación real** | *«faltan 1 h 10 min y la sede exige 2 h»* |
| El maestro de agenda ve la rejilla de la sede | 7 columnas · 168 cupos |
| Y ve ocupado el cupo que admisión acaba de reservar | a las 11:00 |
| **Pero sin el nombre de quien lo ocupa** | 1 ocupado, ninguno con nombre |

Más **25 pruebas unitarias** del módulo puro `day-board`: filas, columnas,
orden, pausa contra fuera de jornada, sobrecupo, estados no previstos y
recuentos.

Dos comprobaciones se rehicieron porque pasaban sin probar nada: la de
privacidad se hacía sobre un día sin citas —«no se ve ningún nombre» era cierto
por vacío— y la de cancelación daba por supuesto que el cupo siempre vuelve,
cuando **solo vuelve si queda antelación suficiente**.

| Comprobación | Resultado |
|---|---|
| Pruebas unitarias | **1.052 pass, 0 fail** |
| Recorridos E2E | **222 comprobaciones, todo verde** |
| `biome check` sobre lo tocado | Limpio |
| `tsc --noEmit` en `packages/api` y `apps/web` | Limpio |
| `bun run build` | Correcto |
| En pantalla | Sin errores de consola, con datos reales |

---

## 7. Lo que sigue faltando

- **Vista de mes y de lista** en el calendario maestro; siguen estando solo Día
  y Semana.
- **Copiar semana**, que está en el diseño del editor de parrilla.
- **Cupos reservados por tipo**: la parrilla no reserva cuota para primera vez
  y control por separado.
- **Agenda por recurso**: el cruce de horarios se valida por profesional, no
  por consultorio. La rejilla ya se puede filtrar por consultorio, pero el
  consultorio no tiene agenda propia.
- **Varias sedes a la vez en la rejilla.** Hoy se mira una sede por vez; una
  institución con cinco no ve las cinco en la misma pantalla.
