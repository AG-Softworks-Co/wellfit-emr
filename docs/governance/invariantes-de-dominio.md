# Invariantes de dominio, financiador del episodio y diagnóstico principal

> Estado: implementado y en verde. Rama `feat/maestro-parrilla-en-linea-actual`,
> commits `aa8526f` (D-1) y `cca7d90` (D-2 + invariantes).

## Por qué existe este documento

Tres cosas que se decidieron juntas porque responden a la misma pregunta —¿qué
tiene que constar de una atención para que exista como atención?— y una cuarta
que salió de ellas sin estar planificada.

## D-1 · El financiador cuelga del episodio, no del paciente

Un paciente cambia de aseguradora; sus episodios pasados no cambian de pagador.
Leer la cobertura del paciente en el momento del reporte reescribe la historia
cada vez que alguien cambia de trabajo.

- `encounter.coverage_id` referencia explícita a `coverage`.
- `encounter_coverage_period` guarda el historial: quién pagaba y desde cuándo.
  Un episodio largo puede cambiar de financiador a mitad, y lo prestado antes
  del cambio lo sigue debiendo el primero.
- Lógica pura en `packages/api/src/clinical/encounter-coverage.ts`, probada sin
  base de datos (20 pruebas). El router solo consulta, autoriza y audita.

**Nullable a propósito.** Un paciente inconsciente en urgencias no tiene
cobertura verificada; un `NOT NULL` aquí impediría abrirle el episodio. Una
regla de datos no puede impedir atender. La exigencia vive donde de verdad
importa: **no se cierra un episodio sin financiador**.

**El motivo se pide al cambiar, no al asignar.** Completar no es corregir.
Rellenar un hueco es trabajo administrativo normal; cambiar de financiador es
una afirmación distinta sobre quién paga, y esa sí necesita justificación.

## D-2 · No se cierra un episodio sin diagnóstico principal

Un episodio sin `diagnosis.rank = 1` es una atención de la que no consta de qué
se atendió a la persona. No se reporta, no se factura y, sobre todo, no se lee.

- Se comprueba **antes** que el destino de egreso: con las dos cosas mal, se
  avisa primero de la clínica y no de la de trámite.
- Se exige al cerrar y no antes, por lo mismo que la cobertura: durante la
  atención el diagnóstico se está construyendo.
- Código de error `NO_PRINCIPAL_DIAGNOSIS` en `clinical/discharge.ts`.

**Solo a cierre futuro.** Los 2 episodios ya cerrados sin diagnóstico principal
quedan declarados con motivo `ANTERIOR_A_REGLA` y la fecha de activación de la
regla. R—07 prohíbe reescribir el pasado; lo que no puede ser es que nadie los
encuentre.

## Las invariantes de dominio

Nueve afirmaciones sobre estados que el modelo no debe admitir jamás.

```bash
cd packages/api && bun run invariants
DATABASE_URL=file:/ruta/a/copia.db bun run invariants
```

| id | qué afirma |
| --- | --- |
| `bed-occupied-by-closed-encounter` | Ninguna cama ocupada por un episodio cerrado |
| `bed-occupied-without-stay` | Ninguna cama ocupada sin paciente dentro |
| `inpatient-without-location` | Ningún hospitalizado sin ubicación |
| `closed-without-coverage` | Ningún episodio cerrado sin financiador (D-1) |
| `closed-without-principal-diagnosis` | Ningún episodio cerrado sin principal (D-2) |
| `closed-without-end-date` | Ningún `finished` sin `ended_at` |
| `dispense-after-encounter-closed` | Ninguna dispensación posterior al cierre |
| `overlapping-coverage-periods` | Ningún tramo de cobertura solapado |
| `active-participant-on-closed-encounter` | Ningún responsable activo en atención terminada |

**No son pruebas unitarias.** Una prueba dice que una función se comporta con
las entradas que le doy; esto dice que la base no contiene un estado imposible,
viniera de donde viniera. Cuando una falla no hay que arreglar la comprobación:
hay un camino de código que rompió el modelo.

**Están en SQL y no en el ORM** para poder correrlas contra cualquier base —una
copia de producción, un volcado de soporte— sin levantar la aplicación.

**Deuda declarada, no silenciosa.** `compliance_exception` guarda los
incumplimientos conocidos con motivo, fecha de la regla y quién los declaró. Lo
que está ahí sale como conocido; lo que no, sale en rojo, y el proceso sale con
código distinto de cero — sirve de puerta en CI, no solo de informe.

### Origen

Un recorrido E2E falló a mitad, su limpieza no corrió, y quedaron dos camas
ocupadas por episodios que ya no existían. Se liberaron a mano y ahí podría
haber terminado. Pero eso no es un incidente de pruebas: es un estado que el
sistema permitió representar, y si lo permite en desarrollo lo permite en
producción, donde nadie mira.

## Dos defectos que encontraron nada más nacer

1. **El alta no cerraba las participaciones.** 24 profesionales figuraban como
   responsables de atenciones terminadas: la carga asistencial y la
   responsabilidad quedaban mal atribuidas para siempre. Corregido dentro de la
   transacción del alta.
2. **El seed fechaba las dispensaciones en «ahora»** sin mirar la ventana del
   episodio, produciendo 4 dispensaciones posteriores al cierre. El router ya lo
   prohibía: era un estado que solo la siembra podía crear.

## Saneamiento de la base local

```bash
cd packages/api && bun run sanitize
```

Repara lo que es reparación —participaciones con la fecha de su propio episodio,
espejo de camas contra el tramo de estancia, fechas sintéticas de siembra—,
asigna financiador donde el paciente tiene cobertura registrada, y **declara** lo
que no se puede arreglar sin reescribir el pasado. A un paciente sin ninguna
cobertura registrada **no se le inventa un financiador**: sería exactamente el
error que estas reglas vienen a impedir.

Endurecer una regla en una base de desarrollo con 29 episodios cuesta casi nada;
la misma regla en producción con miles de episodios abiertos es un proyecto de
saneamiento con implicación clínica. La ventana barata es esta y se cierra sola.

---

# Reglas operativas que salieron de aquí

## R-OP-1 · Una red no sustituye a una guardia

Las nueve invariantes de arriba atrapan **después**: el episodio ya está
cerrado, el paciente en su casa, la atención sin financiador que nadie va a
poder reconstruir. Una guardia impide **antes**. Se quieren las dos, en ese
orden.

Cuando una invariante se pone roja, la pregunta no es «¿cómo arreglo estas
filas?» sino «¿qué camino de código pudo escribirlas, y por qué no tenía
guardia?».

## R-OP-2 · Una puerta sin guardia produce un síntoma nuevo por cada regla

Si una entidad tiene dos caminos de escritura y solo uno comprueba, cada regla
que se escriba en el bueno se podrá saltar por el otro. El vocabulario partido
de la modalidad fue el primer síntoma; el siguiente habría sido otro campo.

Guardias vivas hoy, con su prueba de ruta única en
`services/encounter-creation.guard.test.ts`:

| entidad | punto único |
| --- | --- |
| abrir episodio | `services/encounter-creation.ts` |
| cerrar episodio | `services/encounter-closing.ts` |
| citar | `scheduling/extemporaneous-booking.ts`, aplicada en los tres routers |

Auditoría de qué más tiene varias puertas:
[`auditoria-puertas-de-escritura.md`](auditoria-puertas-de-escritura.md).

## R-OP-3 · Una prueba que no se ha visto fallar es decoración

Toda guardia nueva se comprueba **rompiéndola a propósito** antes de darla por
buena.

No es ceremonia. Al escribir la guardia de reserva, la comprobación de que el
router llamaba a `validateBooking` **seguía verde con la llamada renombrada**:
buscaba el nombre, y la línea del `import` ya lo contiene. Se descubrió
probándola, y no había otra forma de descubrirlo.

## R-OP-4 · El seed obedece los mismos invariantes que producción

Una base de demostración que nace incumpliendo enseña al equipo que los
incumplimientos son normales, y es la vía más silenciosa por la que un patrón
del legado vuelve a entrar.

Tras una siembra limpia, `bun run invariants` debe salir en verde con **cero**
incumplimientos. Si el seed necesita representar un estado histórico que ningún
flujo puede producir, lo **declara** en `compliance_exception` con su motivo —
no lo cuela.

Esto ya cobró una vez: el seed producía 24 episodios cerrados sin financiador, 2
sin diagnóstico principal y 24 participaciones abiertas. El saneador los
arreglaba después. Ahora no hay nada que sanear.

**Y cobró una segunda vez, con una lección más incómoda.** Con las pruebas, el
E2E y las invariantes **todas en verde**, `bun run seed --clean` fallaba: la
guardia de reserva rechazaba las citas que el propio seed creaba. Ninguna puerta
lo vio porque todas corrían sobre una base **ya sembrada** — ninguna ejercitaba
el camino que crea los datos desde cero.

Debajo había un estado imposible que el seed llevaba produciendo desde siempre:
**dos pacientes citados con el mismo profesional al mismo minuto**. La hora era
idéntica para todos y solo cambiaba el mes.

De ahí sale el añadido a esta regla:

> **Una siembra limpia es parte de las puertas, no un paso previo.** Verde sobre
> una base existente solo dice que el sistema no se rompe con datos que ya
> están; no dice nada sobre el camino que los crea. `bun run seed --clean` va
> antes que el E2E, siempre.

## R-OP-5 · Toda ruta de creación que un usuario recorre por pantalla necesita un E2E que pase por la pantalla

`Nueva atención` no podía crear **ninguna** atención: su desplegable de clase
estaba conectado al catálogo `GrupoServicios` y el servidor valida contra
`AMB/EMER/IMP/OBSENC`. Cada envío se rechazaba, y nadie lo vio porque el seed y
la agenda creaban episodios por otros caminos y taparon el hueco.

Un recorrido que llama a la API prueba la API. El camino que recorre una persona
—con sus desplegables, sus catálogos y sus valores por defecto— solo lo prueba
algo que pase por ahí.

Estado: [`auditoria-rutas-de-usuario.md`](auditoria-rutas-de-usuario.md).

---

# Deuda con disparador

Una deuda con fecha se aplaza. Una deuda con disparador se paga cuando toca.

## D-OP-1 · Unificar la aplicación de las barreras clínicas · **antes de añadir la siguiente barrera**

`ai/agent.ts` y `routers/medication-orders.ts` llaman las dos a las mismas
funciones puras —`checkAllergies`, `checkInteractions`, `checkMaxDose`— pero
**cada una orquesta por su cuenta**: decide qué bloquea, qué avisa y qué escribe
en las columnas de resultado.

Hoy no hay riesgo: ninguna prescripción se salta las comprobaciones.

**El disparador:** el día que alguien vaya a escribir R—11 —o cualquier barrera
nueva— primero se unifica la orquestación en un punto único, y después se añade
la barrera. Añadirla antes la deja aplicada en una puerta y ausente en la otra,
en silencio.

> Duplicada envejece peor que ausente, porque parece resuelta.

Si estás leyendo esto porque vas a añadir una barrera: este es el aviso.
