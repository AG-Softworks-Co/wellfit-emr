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

### 1. No hay verificación de alergia al prescribir — **crítico**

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

### 2. No hay verificación de interacciones ni de dosis — alto

No existe comprobación de interacción entre fármacos, ni de dosis máxima, ni de
dosis por peso en pediatría. Se puede prescribir cualquier cantidad de cualquier
cosa a un paciente de cualquier edad.

Para consulta externa con receta revisada por el propio médico es asumible. Para
hospitalización, no.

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

1. **Verificación de alergia al prescribir.** Es la diferencia entre un sistema
   que registra y uno que protege. Requiere primero la decisión de vocabulario.
2. **Interacciones y dosis máxima**, aunque sea con un catálogo reducido de los
   fármacos que la institución realmente usa.
3. **Cerrar GAP-GEO-001** con el padrón UBIGEO: sin distritos no hay dirección
   completa y eso afecta a cualquier reporte territorial.
4. **Limpiar los mensajes que citan instituciones colombianas.**
5. **Agrupar las pestañas de la atención.**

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
