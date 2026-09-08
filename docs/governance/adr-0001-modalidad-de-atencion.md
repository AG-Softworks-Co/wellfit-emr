# ADR-0001 · Se retira `care_modality`; `encounterClass` es la fuente única

- **Fecha:** 2026-09-08
- **Estado:** aceptado, implementado
- **Contexto:** localización peruana, §5 de `especificacion-localizacion-peru-his.md`
- **Relacionado:** [`invariantes-de-dominio.md`](invariantes-de-dominio.md), decisión D-3 (aislamiento del residuo colombiano)

## Este documento existe para evitar una cosa concreta

Que dentro de seis meses alguien mire `encounterClass`, eche en falta la
telemedicina, y **reintroduzca exactamente la columna que se acaba de retirar**.
Si eso pasa, la decisión de abajo no habrá servido de nada y el residuo volverá
con otro nombre.

## Qué había

Tres columnas en `encounter` para un mismo eje:

| columna | vocabulario | validada |
| --- | --- | --- |
| `encounter_class` | `AMB` / `EMER` / `IMP` / `OBSENC`, cerrado y tipado | sí, `isEncounterClass` |
| `care_modality` | tabla RIPS `ModalidadAtencion` (Resolución 2275/2023, Colombia) | en una de las dos puertas |
| `modalidad_atencion_code` | **la misma tabla RIPS** | en una de las dos puertas |

Las dos últimas se comprobaban contra el mismo catálogo, desde la misma función
del mismo router. Eran el mismo hecho escrito dos veces. En pantalla también:
el formulario de episodio mostraba dos desplegables —«Modalidad de atención \*» y
«Modalidad atención (RIPS)»— alimentados por la misma consulta, y cada uno
rellenaba al otro cuando estaba vacío.

## Decisión

**Se retiran las dos al legado** (`legacy_rips_encounter_modality`, migración
`0024`). `encounter.encounter_class` queda como fuente única de la modalidad que
§5 pide: ambulatoria / hospitalaria / emergencia.

## Por qué, en orden de peso

1. **El eje es ortogonal.** Presencial / extramural / telesalud no es una
   alternativa a ambulatoria / urgencias / hospitalización: son dos preguntas
   distintas sobre la misma atención. Una teleconsulta es ambulatoria **y**
   telemedicina a la vez. Meter las dos en una columna obliga a elegir cuál se
   pierde.
2. **El vocabulario es ajeno.** «Extramural jornada de salud», «Telemedicina
   telexperticia» son categorías de la normativa colombiana. Perú regula
   telesalud, pero no con estos códigos ni con estos cortes.
3. **Estaba duplicada y una de las puertas no la validaba** — ver más abajo.

### Un argumento que NO se usa

Que ninguna de las 29 filas de la base local use telemedicina. **Eso no sostiene
nada**: es una base de desarrollo con datos sembrados, y que nadie haya
registrado telesalud en un *seed* no dice si la institución la practica. Se
apunta como pregunta abierta al cliente, no como evidencia.

## Qué se pierde

`modalidadGrupoServicioTecSal`, campo del generador RIPS, se queda sin origen.
**El generador falla ruidosamente** (`RipsGeneratorRetiredError`) en vez de
emitir el campo vacío: un generador de legado que produce ficheros incompletos
en silencio es más peligroso que uno que se niega a arrancar, porque el segundo
se descubre el primer día y el primero el día de la auditoría. El cuerpo del
generador se conserva sin invocar — el mapeo campo a campo es documentación del
formato, y G-02 pide coexistencia, no amnesia.

Clínicamente no se pierde nada: ninguna de las 29 atenciones decía en esas
columnas algo que `encounter_class` no dijera ya.

## Corrección posterior · el vocabulario ya existe

> Añadido el 2026-09-08, tras la auditoría de rutas de usuario.

Este ADR daba por hecho que un campo de telesalud habría que diseñarlo desde
cero y preguntarle al cliente si hace falta. **Las dos cosas eran inexactas.**

La agenda ya tiene modalidad: `availability_schedule.modality`,
`availability_slot.modality` y `appointment_waitlist.modality` usan
`presencial | telemedicina | domiciliaria`, y en la base local hay 1.092 cupos
de telemedicina sobre 6.912.

Es un vocabulario neutro, corto y que no viene de la Resolución 2275/2023.

**Los 1.092 cupos son datos sembrados y no prueban nada** sobre si la
institución practica telesalud — exactamente igual que el «0 de 29» no probaba
lo contrario. Lo que prueban es que el **vocabulario** existe en el sistema y
está integrado en la agenda. La pregunta al cliente sigue abierta. Cuando la telesalud tenga que llegar al episodio, **se deriva de
ahí** — no se inventa, y desde luego no se reabre la columna colombiana.

La pregunta al cliente también cambia de forma: no es «¿hacen telesalud?» sino
«la agenda ya la contempla; ¿se usa, y necesita constar en el episodio y en el
reporte?».

Nada de esto cambia la decisión de retirar `care_modality`. La refuerza: había
un vocabulario ajeno ocupando el sitio de uno propio que ya existía en el
sistema.

## Qué dispararía crear el campo de telesalud

Si el cliente confirma que hace **telesalud o atención extramural**, se crea un
campo nuevo — y estas son sus condiciones, escritas ahora para que no se
negocien luego:

- **Ortogonal**: columna propia, no un valor más de `encounter_class`. Una
  teleconsulta seguirá siendo `AMB`.
- **El vocabulario de la agenda** (`presencial | telemedicina | domiciliaria`),
  que ya existe y ya se usa. No se traducen los códigos de la 2275/2023, no se
  reutiliza ninguno, y **no se inventa ninguno**.
- **Cerrado y tipado** como `ENCOUNTER_CLASSES`, con el mapa de etiquetas
  derivado del tipo — nunca escrito a mano.
- **Un solo punto de escritura**: `createEncounterRecord`.

Lo que **no** es motivo para reabrir esto: necesitar generar RIPS. Si aparece esa
necesidad, la conversación que toca es de qué país es el despliegue.

## La causa, que era más grave que el síntoma

El vocabulario partido —26 filas con `01`, 3 con `intramural`— era el síntoma.
La causa era que **había dos caminos para crear un episodio y solo uno tenía
guardia**: `encounters.create` validaba contra los catálogos y
`scheduling.startEncounter` insertaba directo, con valores por defecto
(`"ambulatory"`, `"intramural"`) que ningún vocabulario del sistema admite.

Una puerta sin guardia no produce un problema: produce uno nuevo por cada regla
que se añada. Hoy la modalidad, mañana la cobertura, la ubicación o el
participante.

Por eso el arreglo no fue re-vocabularizar la columna:

- `packages/api/src/services/encounter-creation.ts` es **el único punto de
  creación de episodios**. Toda la validación vive ahí.
- `scheduling.startEncounter` no crea: invoca.
- `encounter-creation.guard.test.ts` falla si aparece una segunda ruta de
  inserción, y se ha comprobado que falla de verdad introduciendo una a
  propósito.

## Y la regla de los mapas de etiquetas

La UI tapaba el dato roto. `CARE_MODALITY_LABELS` traducía tanto `01` como
`intramural` a «Intramural», así que un valor inválido se pintaba idéntico a uno
correcto — invisible justo para la persona que podía corregirlo. Y como los
desplegables se construían **desde el mapa**, ofrecían la misma opción dos veces.

Regla general, aplicada en `apps/web/src/lib/clinical-labels.ts`:

> Un mapa de etiquetas se **deriva** de un vocabulario cerrado y nunca es un
> superconjunto escrito a mano. Si el tipo tiene cuatro valores, el mapa tiene
> cuatro entradas y lo garantiza el compilador. Todo valor no reconocido se
> pinta **crudo y marcado**, jamás traducido a una etiqueta bonita.

Un dato inválido que se pinta como válido es peor que un dato inválido visible.
