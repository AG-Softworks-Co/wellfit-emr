# Feriados nacionales y bloqueos recurrentes

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-parrilla-en-linea-actual` |
| Migración | `0018_schedule_exception_series` |
| Pruebas | 1.027 unitarias · 200 comprobaciones E2E |

Los dos huecos que la auditoría del editor de parrilla dejó señalados
—[`maestro-parrilla-qa.md`](maestro-parrilla-qa.md), sección 6— y que una
clínica repite todos los años y todas las semanas.

---

## 1. Lo que pasaba

**Cada feriado se bloqueaba a mano.** Son **16 al año en Perú** y **18 en
Colombia**, y varios no tienen fecha fija: los de Semana Santa dependen de la
Pascua, y en Colombia la **ley Emiliani** corre siete al lunes siguiente.
Alguien tenía que acordarse de los dieciocho, calcular los móviles y no
saltarse ninguno. El que se saltaba dejaba la agenda publicando cupos de un día
en que no había nadie, y el paciente se enteraba al llegar.

**Los bloqueos recurrentes no existían.** «Reunión clínica todos los viernes de
15:00 a 16:00» había que crearla semana a semana: en una parrilla anual son
cincuenta bloqueos a mano.

La pantalla tenía un «Repetir bloqueo», pero lo resolvía el navegador llamando
a `createException` una vez por semana. Si la tercera llamada fallaba quedaban
dos bloqueos sueltos, sin forma de saber que eran la misma cosa ni de
deshacerlos juntos. Y solo sabía repetir por semanas: **un comité que se reúne
el primer lunes de cada mes no se puede expresar así.**

---

## 2. El calendario

`packages/api/src/scheduling/holidays.ts` — módulo puro, 26 pruebas.

La Pascua se calcula con el algoritmo gregoriano anónimo
(Meeus/Jones/Butcher); de ella cuelgan dos feriados en Perú y cinco en
Colombia, así que no se puede tabular. Está comprobada contra las fechas
publicadas de 2024, 2025, 2026, 2027 y 2030, y se verifica que caiga en domingo
todos los años entre 2024 y 2040.

**Perú, 16** según la Ley 31794. Los cuatro últimos —7 de junio, 23 de julio,
6 de agosto y 9 de diciembre— se incorporaron en 2024, así que **antes de ese
año el calendario devuelve 12 y no los inventa hacia atrás**. Perú no aplica la
ley Emiliani: sus feriados fijos no se mueven aunque caigan en domingo.

**Colombia, 18.** Siete los corre la ley Emiliani al lunes siguiente; tres más
cuelgan de la Pascua *y además* se corren —Ascensión, Corpus Christi y Sagrado
Corazón, a 43, 64 y 71 días—. Jueves y Viernes Santo **no** se corren.

### El año en que Colombia tiene 17

Cuando la Pascua cae tarde, el **Sagrado Corazón coincide con el San Pedro
corrido al lunes**: pasa en **2025, 2030 y 2038**. Si se dejaran los dos por
separado se crearían dos bloqueos sobre las mismas horas, y el segundo no
encontraría ningún cupo libre que bloquear: quedaría registrado como si no
hubiera hecho nada. Se fusionan en un día con los dos nombres.

Perú conserva las dos Fiestas Patrias porque son dos días distintos, 28 y 29 de
julio, no un feriado duplicado.

---

## 3. La repetición

`packages/api/src/scheduling/exception-recurrence.ts` — módulo puro, 24 pruebas.

| Cadencia | Qué expresa |
|---|---|
| Semanal | «Todos los viernes», y con intervalo, «un viernes sí y otro no» |
| Mensual por ordinal | «El primer lunes de cada mes», «el último viernes» |

El ordinal cuenta **apariciones del día**, no semanas del calendario: el primer
lunes de un mes que empieza en jueves sigue siendo el primer lunes. Las semanas
del intervalo se cuentan **desde el inicio de la serie**, no desde el lunes del
calendario.

Se recorre día a día en hora local: un bloqueo de las 15:00 tiene que ser las
15:00 de la clínica todas las semanas, también cuando el país cambia de hora.

Tope de **300 ocurrencias** — un año de lunes a viernes son 261 días hábiles—,
que frena una serie que abarque décadas por un error al teclear el año.

---

## 4. Cómo se aplican

Las ocurrencias se materializan como **excepciones normales** con un
`seriesId` compartido. Todo lo que ya lee excepciones —la parrilla, el
calendario maestro, la agenda del día, el mostrador— sigue funcionando sin
cambios.

| Endpoint | Qué hace |
|---|---|
| `scheduling.listHolidays` | El calendario del año, marcando los ya bloqueados |
| `scheduling.applyHolidays` | Bloquea los seleccionados en una transacción |
| `scheduling.previewRecurringBlock` | Las fechas y el impacto antes de tocar nada |
| `scheduling.createRecurringBlock` | Crea la serie entera en una transacción |
| `scheduling.releaseExceptionSeries` | Deshace la serie completa |

Todo bajo `scheduling.manage`, salvo las dos consultas, que son de lectura.
Las citas se cancelan **antes** de bloquear, para que el cupo que libera la
cancelación quede bloqueado y no vuelva al mostrador como disponible.

**El país lo elige quien lo pide**, no la sede: la base no guarda país y no se
inventó aquí una columna que nadie llena.

---

## 5. En pantalla

En **Bloqueos**:

- **«Feriados nacionales»** abre el calendario del año con país y año. Los
  móviles llevan su etiqueta, los ya bloqueados aparecen marcados y no se
  pueden volver a elegir. Se desmarcan los días que la institución sí atiende
  —una clínica de urgencias que abre el 1 de mayo— y se aplica el resto.
- **«Repetir bloqueo»** ahora ofrece cadencia semanal o mensual, y la frase de
  la repetición junto al número de ocurrencias **la calcula el servidor**: es el
  mismo módulo que las va a materializar, así que lo que se enseña y lo que se
  guarda no pueden separarse.
- El detalle de un bloqueo de una serie muestra su repetición y ofrece
  **«Liberar toda la serie»**.

---

## 6. Comprobado

Recorrido E2E `agenda-holidays-recurring` — **25 comprobaciones** contra la
pila levantada, sin sustituir base ni sesión:

| Qué se defiende | Evidencia |
|---|---|
| Perú publica 16 y Colombia 17 o 18 | contado en 2027 |
| Los pascuales se calculan y se marcan como móviles | Jueves y Viernes Santo |
| La ley Emiliani corre Reyes al lunes | verificado el día de la semana |
| Una fecha que no es feriado se rechaza | 400 |
| **Un feriado deja de ofrecer cupos en el mostrador** | de reservables a 0 |
| **Y los recupera enteros al liberarlo** | vuelve al recuento inicial |
| El año entero se bloquea de una vez | 16 días |
| Aplicar dos veces no duplica nada | 16 omitidos, 0 nuevos |
| La serie se deshace de una vez | 16 bloqueos liberados |
| Liberar una serie inexistente | 404 |
| La vista previa enseña las ocurrencias antes de tocar nada | 4 viernes |
| Sin días, franja invertida, repetición que no cae nunca | 400 cada una |
| **El primer viernes pierde los cupos de su franja** | y solo esos |
| **Se retiran exactamente los que anunció la vista previa** | 56 en 4 semanas |
| Las ocurrencias se reconocen como serie y traen su frase | `recurrenceLabel` |
| Liberar la serie devuelve los cupos de todas las semanas | recuento restaurado |
| El comité del primer lunes cae siempre en el primer lunes | 3 meses |
| Admisión no puede crear bloqueos recurrentes | 403 |

Y en el navegador: el diálogo lista los 16 feriados peruanos de 2026 con sus
fechas y etiquetas, y la repetición mensual dice *«Cada mes, el primer domingo,
de 08:00 a 09:00 · 4 ocurrencia(s)»* — una por mes, contando por meses del
calendario.

| Comprobación | Resultado |
|---|---|
| Pruebas unitarias | **1.027 pass, 0 fail** (antes 977) |
| Recorridos E2E | **200 comprobaciones, todo verde** |
| `biome check` sobre lo tocado | Limpio |
| `tsc --noEmit` en `packages/api` y `apps/web` | Limpio |
| `bun run build` | Correcto |

---

## 7. Lo que sigue faltando

De la lista de [`maestro-parrilla-qa.md`](maestro-parrilla-qa.md) quedan:

- **Vista de mes y de lista** en el calendario maestro; solo están Día y Semana.
- **Copiar semana**, que está en el diseño.
- **Cupos reservados por tipo**: la parrilla no reserva cuota para primera vez
  y control por separado.
- **Agenda por recurso**: el cruce de horarios se valida por profesional, no
  por consultorio.

Y uno nuevo que este trabajo deja a la vista: los feriados se aplican **sede
por sede**. Una institución con cinco sedes repite la operación cinco veces.
