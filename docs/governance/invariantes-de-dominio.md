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
