# Auditoría del HIS · ¿tenemos MVP clínico?

Recorrido completo del software ejecutando los flujos contra la API real con una
sesión de usuario, no leyendo el código. Cada hallazgo se comprobó provocándolo.

**Fecha:** 5 de septiembre de 2026 · 835 pruebas en verde · 24 pantallas cargadas
sin errores.

---

## Respuesta corta

**Sí para operar consulta externa y urgencias; no todavía para hospitalización
con medicación de riesgo.** El circuito administrativo-clínico está completo y
las invariantes se sostienen bajo prueba. Lo que falta no son funciones sueltas:
es la capa de **seguridad del medicamento**, y su ausencia es lo único que
impediría poner esto delante de un paciente sin supervisión.

---

## Lo que se probó y funciona

Ejecutado de punta a punta en una sola sesión:

| Paso | Resultado |
| --- | --- |
| Crear paciente | Correcto por API |
| Agendar cita | Correcto |
| Confirmar → llegada | Correcto, con guardas de transición |
| Marcar inasistencia tras llegada | **Rechazado**, como debe ser |
| Abrir atención | Correcto |
| Diagnóstico, observación, procedimiento | Correcto, con validación de catálogo |
| Corregir diagnóstico sin motivo | **Rechazado** (R—07) |
| Corregir con motivo | Correcto; historial de 2 revisiones, cadena íntegra |
| Prescribir | Correcto |
| Dispensar | Correcto |
| Devolver por «reagendamiento» | **Rechazado** (R—03) |
| Devolver por causa clínica | Correcto |
| Facturar con vínculo falso | **Rechazado** (R—06) |
| Facturar con vínculo válido | Correcto |
| Conciliar | Detecta «1 acto sin facturar» |
| Trasladar | Episodio **sigue abierto** (R—02) |
| Alta a referencia sin referencia | **Rechazado** |
| Alta a domicilio | Correcto, episodio cerrado |
| Orden de laboratorio, referencia, administración | Correcto |
| Auditoría | Registró los 8 actos con cadena de hash |

Un código CIE-10 inventado se rechaza contra el catálogo. Nada de esto estaba
simulado: son las mismas llamadas que hace la interfaz.

---

## Lo que falta, por gravedad

### 1. No había verificación de alergia al prescribir — **crítico, resuelto**

Se registró en un paciente una alergia a **penicilina**, criticidad alta,
reacción «anafilaxia». Acto seguido se le prescribió **Penicilina G**.

El sistema aceptó la prescripción **sin un solo aviso**.

Es el hallazgo más importante de esta auditoría. Todo lo demás son molestias
operativas; esto es un daño posible. Ninguna otra pieza del sistema compensa su
ausencia: la alergia se muestra en la cabecera del paciente, pero mostrar no es
comprobar.

**Qué hace falta decidir antes de construirlo** —y por eso no lo implementé por
mi cuenta—: con qué vocabulario se comparan alérgeno y fármaco. Hoy la alergia
guarda texto libre (`substanceCode: "Penicilina"`) y el medicamento guarda
denominación común y código ATC. Un cotejo por texto daría falsos negativos
(«bencilpenicilina» no coincide con «penicilina») y falsos positivos, y **un aviso
que falla la mitad de las veces se aprende a ignorar** — que es peor que no
tenerlo, porque además crea confianza.

Propuesta: codificar el alérgeno contra un vocabulario cerrado —grupo ATC es lo
más directo, dado que ya se guarda el ATC del medicamento— y comparar por grupo.
Requiere decisión de Hernán sobre el catálogo.

#### Decisión tomada y construida

**Vocabulario: subgrupo ATC de cuarto nivel** (`J01C`), no de quinto.

El cuarto nivel no es comodidad. El catálogo de medicamentos codifica
«Penicilina G Benzatínica 1.200.000 U.I.» como `J01CE01` en una entrada y como
`J01CE08` en otra —el mismo fármaco, dos códigos—. Una alergia guardada al
quinto nivel no habría avisado ante la mitad de las presentaciones. Al cuarto,
ambas caen bajo `J01C`.

Se descartó codificar contra DCI: las 9.610 entradas de esa tabla no traen ATC
(`extra_data` en nulo), así que haría falta una tabla de mapeo que no existe.

**Cobertura medida:** 156.552 de las 165.873 entradas del catálogo (94,4 %)
traen ATC válido. Los 234 subgrupos que de hecho aparecen forman el catálogo de
alérgenos, que se deriva del propio catálogo de medicamentos en vez de
declararse a mano.

**Conducta: bloqueo con justificación clínica obligatoria.** El servidor rechaza
la prescripción; para mantenerla hay que escribir por qué. Quedan registrados
quién autorizó, cuándo, qué medicamento, contra qué alergia y con qué
justificación —`medication_order.allergy_conflict.overridden` en la cadena de
auditoría; el intento rechazado también deja acta,
`medication_order.allergy_conflict.denied`—.

**El tercer resultado.** El cotejo no es un booleano. Si la prescripción no trae
ATC (el 5,6 % del catálogo, o un medicamento escrito a mano) o la alergia está
en texto libre anterior a esta codificación, el sistema **no ha comprobado
nada**, y eso no es «no hay alergia». La prescripción se guarda marcada
`unverifiable` con el motivo, la cabecera del paciente dice «sin codificar: no
se comprueba al prescribir», y las 20 prescripciones ya existentes en la base
local quedaron marcadas así por migración: dejarlas en `clear` habría afirmado
de ellas una comprobación que nunca ocurrió.

**Captura.** Los dos campos de texto libre —«Código de sustancia» y «Sistema de
codificación»— se sustituyeron por un buscador. Se escribe «penicilina» y se
guarda `J01C`: se busca por la palabra que dice el paciente y se guarda el
código que el sistema puede comparar.

**La vía del asistente también queda cerrada.** La herramienta de prescripción
del chat escribe por la vía directa, sin pasar por el router: sin comprobación
ahí, la barrera existiría en la pantalla y no en la mitad del sistema que
escribe sola. Ahí no hay excepción posible —la justificación la firma quien
prescribe, y el asistente no puede firmarla en su nombre—: solo puede negarse.

**Comprobado en la pantalla real** (6 de septiembre): con el paciente que tiene
la alergia `J01C` codificada, elegir «PENICILINA G. SODICA» del catálogo CUM
autocompleta el genérico como **BENZILPENICILINA** —el caso exacto que un cotejo
por texto no habría detectado— y al enviar aparece el panel «Alergia
documentada» nombrando grupo, criticidad y reacción, con el campo de
justificación obligatorio y el botón «Prescribir pese a la alergia». No se creó
la prescripción: se canceló.

Antes ya estaba cubierto por 26 pruebas (lógica pura, el manejador a través del
router real y la consulta contra SQLite real), la comprobación de la agregación
sobre las 165.873 filas del catálogo —234 grupos, `J01C` con 4.139
presentaciones— y la migración aplicada sobre `local.db`.

### 2. No había verificación de interacciones ni de dosis — alto, **la mitad resuelta**

No existía comprobación de interacción entre fármacos, ni de dosis máxima, ni de
dosis por peso en pediatría. Se podía prescribir cualquier cantidad de cualquier
cosa a un paciente de cualquier edad.

#### Interacciones: construido

Misma forma que la comprobación de alergia, con la misma decisión de vocabulario
—grupo ATC de cuarto nivel— y la misma conducta: **bloqueo con justificación
clínica obligatoria**, registrada en la cadena de auditoría.

Con dos diferencias que salen de la naturaleza del problema:

- **Solo bloquea la severidad alta.** Una interacción moderada se registra en la
  prescripción y deja pasar. Un AINE sobre un IECA es media consulta de atención
  primaria; bloquearlo convertiría la barrera en un trámite diario, y un trámite
  diario se despacha sin leerlo — se perdería justo la atención que las altas
  necesitan.
- **La cobertura se declara aparte de las parejas.** Un catálogo pequeño que solo
  responda «hay interacción» o «no hay interacción» miente en el segundo caso: la
  inmensa mayoría de las parejas no están en él. `COVERED_GROUPS` dice qué grupos
  se han revisado de verdad; fuera de esa lista la respuesta no es «no hay
  interacción», es **«no se comprobó»**, y así queda escrito en la prescripción.

Se coteja contra la medicación activa **del paciente**, no la del episodio: una
interacción no deja de existir porque los dos fármacos se prescribieran en
atenciones distintas.

> **El catálogo necesita firma clínica.** Son once parejas de amplio consenso,
> declaradas para que el mecanismo exista y se pueda ejercitar. Todas llevan
> `reviewedBy: null` —propuestas, no validadas— y hay una prueba que falla el día
> que alguien las dé por buenas sin firmarlas. Ampliarlo es tarea de Hernán o de
> farmacia, no de ingeniería.

#### Dosis máxima: bloqueada por el modelo, no por falta de trabajo

No se puede calcular una dosis diaria con lo que la prescripción guarda hoy:

- `frequency_text` es texto libre. En la base local conviven `"Cada 8 horas
  PRN"`, `"Cada 24 horas"` y `"30 min antes del desayuno"` — esta última no
  contiene ningún número de tomas.
- `dose` es un conteo de formas farmacéuticas (`"1"`) y `dose_unit` guarda
  `"tableta"`, `"cápsula"`, `"inhalación"`: no es masa.

La concentración en miligramos **sí** está, y viene del catálogo. Lo que falta es
exactamente **un campo estructurado: tomas por día**. Con él, dosis diaria =
tomas × dosis × concentración, y la comprobación es directa.

Es una decisión sobre qué se le exige escribir a quien prescribe, no un problema
de programación: por eso no lo he decidido por mi cuenta. La propuesta sería un
campo opcional junto al texto libre, y el cotejo devolviendo «no verificable»
cuando falte — coherente con las otras dos comprobaciones.

Para consulta externa con receta revisada por el propio médico es asumible. Para
hospitalización, sigue faltando la dosis.

### 3. No se puede registrar un paciente desde el formulario — **bloqueante, corregido**

«Municipio» era obligatorio y el catálogo no tenía ni una opción, así que el
formulario no dejaba pasar. La API sí lo aceptaba: el bloqueo era solo de la
pantalla.

Corregido: el campo se llama ahora **Distrito** —el tercer nivel del UBIGEO
peruano; «municipio» es división colombiana— y no se exige mientras el padrón no
esté cargado (GAP-GEO-001).

### 4. Restos colombianos en datos que se guardan — corregidos

- **Teléfono**: el formulario ponía `+57` por defecto, y ese indicativo **se
  concatena al número que se guarda**. Cada paciente creado sin tocar el campo
  quedaba con un número colombiano. Ahora `+51`.
- **País por defecto**: era Colombia (170) mientras el desplegable ya mostraba
  los veinticinco departamentos peruanos. Ahora Perú (604).

### 5. Se podía administrar medicamento después del alta — corregido

Dispensar sobre un episodio cerrado estaba impedido; **administrar no**. La
asimetría dejaba abierta la mitad más grave: un registro de administración
posterior al alta describe un acto que, según la propia historia, ocurrió
después de que el paciente se fuera.

### 6. Cinco avisos flotantes sobre una explicación ya visible — corregido

La lista de atenciones explicaba «elija una sede» donde iría la tabla y encima
apilaba cinco toasts con el mismo fallo, uno por consulta.

---

## Deudas menores, por orden de molestia

1. **«SISPRO» en mensajes al usuario.** El validador de catálogos dice «no existe
   en el catálogo CIE10 de SISPRO» — institución colombiana. El texto lo lee un
   clínico peruano.
2. **El seed no corre con el servidor levantado.** SQLite admite un solo
   escritor; hay que pararlo. Conviene documentarlo en el README o detectarlo con
   un mensaje claro en vez de un `SQLITE_BUSY`.
3. **1400 filas huérfanas de facturación** en la base de desarrollo, residuo de
   reconstrucciones con `db:push`. No afecta a producción —las claves foráneas se
   aplican, lo comprobé— pero ensucia cualquier consulta agregada sobre la base
   local.
4. **Especialidad del profesional no existe** en el modelo. La columna
   «Profesional» muestra la unidad de servicio, que es el dato real más cercano.
   Si se quiere la especialidad, hay que añadirla y poblarla.
5. **Conciliación de facturación solo por episodio.** Falta la vista agregada por
   sede y periodo para dirigir el trabajo de facturación sin abrir uno a uno.

---

## Experiencia de uso

**Lo que está bien.** Los estados vacíos no mienten: cuando el alcance del rol
impide ver algo, la pantalla lo dice en vez de fingir que no hay datos. Los
mensajes de rechazo explican la razón clínica, no el error técnico —«registre la
referencia antes de dar el alta: sin ella la contrarreferencia no puede volver»
es una frase que enseña el modelo mientras impide el error—. La atención reúne
en una pantalla la cabecera del paciente, la evolución legible y el panel de
pendientes.

**Lo que estorba.**

- **Veintiuna pestañas** en la atención. Envuelven en tres filas y siguen siendo
  muchas para encontrar algo rápido. Agruparlas —clínico / medicación /
  documental / administrativo— reduciría la búsqueda visual.
- **El alcance por sede sorprende.** Un usuario sin alcance global abre
  Atenciones y no ve nada hasta elegir sede. Se explica, pero sería mejor
  recordar la última sede elegida.
- **Formato de fecha del navegador** (`mm/dd/yyyy`) en los filtros, en una
  interfaz por lo demás en español peruano.

---

## Qué haría a continuación, en este orden

La lista viva de lo pendiente —incluido lo que no depende de este equipo— vive
en [`pendientes-mvp.md`](./pendientes-mvp.md). Lo de aquí es el orden que
propuso esta auditoría.

1. ~~**Verificación de alergia al prescribir.**~~ Hecha y recorrida en la
   pantalla real: grupo ATC de cuarto nivel, bloqueo con justificación
   obligatoria.
2. ~~**Interacciones.**~~ Hechas y recorridas: bloqueo en severidad alta,
   registro en moderada, cobertura declarada. **Falta que farmacia firme el
   catálogo**: once parejas propuestas no son una base de conocimiento.
3. ~~**Dosis máxima.**~~ Hecha. La decisión de modelo se tomó: posología
   estructurada **opcional**, cotejo por sustancia ATC de quinto nivel y suma de
   la medicación activa. Sin ella la receta se guarda igual y queda
   `unverifiable`, porque exigirla habría bloqueado todo lo que no se deja medir
   así. **Falta la misma firma que las interacciones**: quince techos propuestos
   no son un vademécum.
4. **Recodificar las alergias ya registradas en texto libre.** Siguen viéndose y
   siguen sin comprobarse; la pantalla ya lo dice, pero decirlo no las corrige.
5. **Cerrar GAP-GEO-001** con el padrón UBIGEO: sin distritos no hay dirección
   completa y eso afecta a cualquier reporte territorial.
6. **El catálogo de medicamentos entero es colombiano.** No son solo los
   mensajes que citan «SISPRO»: `CatalogoCUMs` son 165.873 entradas del CUM
   colombiano sincronizadas desde `fevrips.sispro.gov.co`, con registro INVIMA.
   Es el mismo problema que el `+57` del teléfono, a escala de catálogo. La
   comprobación de alergia funciona sobre él porque el ATC es internacional,
   pero el padrón de fármacos habrá que sustituirlo por el peruano.
7. **Agrupar las pestañas de la atención.**

---

## Veredicto

El sistema **sostiene sus propias reglas bajo prueba**, que es lo raro: intenté
romper siete invariantes por la API y las siete resistieron. La trazabilidad es
real —cadena de hash verificable, motivo obligatorio para corregir, auditoría de
cada acto—.

Para **consulta externa y urgencias**, con receta revisada por el prescriptor,
esto es operable hoy.

Para **hospitalización**, no lo pondría en marcha sin la verificación de alergia.
No por completitud funcional: porque el sistema hoy aceptaría, en silencio, la
prescripción que mata al paciente.

**Actualización.** Esa verificación ya está construida y recorrida en la pantalla
real, y el silencio se acabó: la prescripción se rechaza y solo pasa con
justificación firmada. Lo mismo para las interacciones de severidad alta.

**Segunda actualización.** La dosis máxima ya está construida y recorrida: el
modelo guarda posología estructurada y el cotejo suma la medicación activa de la
misma sustancia, que es el caso —dos recetas correctas por separado— que ninguna
de las otras dos barreras veía.

Lo que sigue faltando para hospitalización no es mecanismo, es **firma**: ni las
once parejas de interacción ni los quince techos de dosis los ha avalado un
farmacéutico. Están declarados como propuestos y una prueba falla el día en que
alguien los dé por validados sin firmarlos, pero eso protege del autoengaño, no
del riesgo.

Y este recorrido, que se hizo a mano, **ya está automatizado**: 49 comprobaciones
en `packages/api/src/e2e/`, repetibles y sin dejar rastro en la base. Lo que
antes era evidencia de un día ahora se pone rojo si alguien lo rompe.
