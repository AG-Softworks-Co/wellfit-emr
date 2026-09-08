# El traspaso de responsabilidad ED → planta

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-parrilla-en-linea-actual` |
| Migración | `0020_care_handoff` |
| Pruebas | 1.114 unitarias · 253 comprobaciones E2E |
| Origen | [`mapeo-outlines-hospitalizacion-urgencias.md`](governance/mapeo-outlines-hospitalizacion-urgencias.md) §2.3 |

---

## 1. Por qué esto y no otra cosa

El *handoff* es la única sección que aparece en **los dos** índices steward
—Urgencias (SYS-007) y Hospitalización (SYS-008)— y tiene sentido: es el punto
donde un paciente cambia de servicio y de responsable.

Se eligió porque **no depende de ninguna decisión abierta**. El modelo ED
(E3/E7), el triaje Manchester, el preingreso FH-D1 y el SoR de enfermería
siguen sin cerrar, y construir sobre ellos sería fijar en el modelo respuestas
que nadie ha dado. El traspaso no toca ninguna de esas preguntas.

---

## 2. El traslado no es el traspaso

Ya existía el traslado —`encounter_location`, con la invariante R—02 de que
**un traslado nunca cierra un episodio**—, pero mueve la cama. El traspaso
mueve **la responsabilidad y lo que el que recibe necesita saber**, y eso hoy
se perdía entre la nota de urgencias y la primera evolución de planta. Es el
punto donde más información se pierde de todo el episodio, y donde se repiten
pruebas que ya estaban hechas.

Son tablas distintas a propósito.

### Nunca bloquea el traslado

**Un paciente crítico no espera a que alguien termine de escribir.** El
movimiento físico ocurre y el traspaso queda pendiente, visible para la unidad
que recibe. Un requisito documental que retiene a un paciente en la puerta es
peor que un traspaso que llega diez minutos tarde.

### Y no mueve ni cierra nada

Es información sobre un cambio que ya ocurrió, no una segunda forma de
trasladar ni de dar de alta. Si este módulo necesitara alguna vez trasladar o
cerrar, el modelo se rompió — es la misma frontera que protege R—02, y el
recorrido E2E la comprueba: tras entregar un traspaso, el episodio sigue en la
misma unidad y sigue abierto.

---

## 3. La estructura: SBAR

| Parte | Qué recoge |
|---|---|
| **Situación** | Por qué está aquí y qué pasó en este servicio |
| **Antecedentes** | Antecedentes, alergias y medicación que importan ahora |
| **Evaluación** | Estado actual, constantes, resultados que ya hay |
| **Recomendación** | Qué queda pendiente y qué se espera de quien recibe |

No se inventó una estructura propia. SBAR es como se traspasa un paciente en la
práctica y lo que la OMS recomienda para el traspaso clínico: quien entrega y
quien recibe ya la conocen, y una estructura nueva obligaría a aprender un
formulario en el peor momento posible.

Cada parte va **en su columna**. Guardarlas juntas en un texto libre haría
imposible saber si falta la evaluación, que es justamente lo que se pierde en
un traspaso apurado.

### El relleno no cuenta como contenido

Un traspaso que dice «ok» en las cuatro partes es **peor que no tenerlo**:
aparenta que la información viajó cuando no lo hizo. Se rechazan los textos
demasiado cortos y los rellenos habituales —«sin novedad», «nada que
reportar», «no aplica»—, y el error dice **qué parte falta**.

La excepción es **Recomendación**: «nada pendiente» es legítimo, y exigir texto
ahí solo produce relleno.

---

## 4. Quién entrega y quién recibe

- **Quien entrega es el profesional del usuario**, no un campo del formulario.
  Dejarlo elegir permitiría firmar un traspaso a nombre de otro.
- **Quien acepta no puede ser quien entrega.** Un traspaso que se acepta a sí
  mismo no traspasa nada: solo deja el registro de que alguien pulsó dos
  botones.
- **Aceptar dos veces se rechaza**, porque borraría quién lo recibió primero.
- **Un traspaso aceptado no se anula.** Ya cambió de manos y quien lo recibió
  actuó sobre él; borrar ese rastro es lo contrario de un registro clínico. Si
  la información cambió, se entrega uno nuevo.

---

## 5. La bandeja

Sin bandeja, un traspaso entregado es un texto que nadie sabe que existe. La
unidad que recibe ve lo que tiene pendiente de aceptar, ordenado por antigüedad,
con **quién lo entrega y desde dónde**.

Un pendiente que lleva más de **30 minutos** se marca como vencido: es lo que
tarda una planta en instalar a un paciente y leer lo que le mandaron. Más allá,
nadie lo ha leído.

---

## 6. Dos defectos que este trabajo destapó

### 6.1 Ningún médico del seed era nadie

El modelo tiene `user_practitioner_link` desde el principio, y **solo el
administrador lo usaba**. Un usuario podía tener el rol de médico y no ser
nadie para el sistema: no podía firmar como profesional, ni entregar un
traspaso, ni figurar como quien recibe.

Ahora la cuenta de médico y la de enfermería se vinculan a profesionales
**distintos**, a propósito: un traspaso lo entrega uno y lo acepta otro, y con
una sola persona ese circuito no se puede recorrer.

### 6.2 El seed cerraba el episodio nada más crearlo

`createEncounterBundle` cerraba el episodio justo después de crearlo y luego
escribía dentro: diagnósticos, procedimientos, medicación y administración
sobre un episodio que, según la propia historia, **ya había terminado**.

Aguantó mientras nadie lo comprobaba. El día que se prohibió administrar
después del alta, el seed **dejó de correr entero** y la base quedaba con un
paciente y ningún cupo. Ahora el episodio se cierra al final, que es además lo
que pasa de verdad: un episodio termina cuando termina, no cuando empieza.

De rebote apareció un tercero: los episodios en curso nacían **sin ningún acto
clínico**, lo que describe un hospital que no existe. Un paciente ya en
consulta tiene procedimientos hechos y pendientes de facturar —que es justo el
estado que la conciliación de R—06 existe para detectar—. Y el recorrido de
facturación tomaba *el primer* episodio abierto: dependía de que le tocara el
adecuado, así que fallaba por suerte y no por un defecto del producto. Ahora
busca uno que tenga algo sin facturar.

---

## 7. Comprobado

Recorrido E2E `care-handoff` — **16 comprobaciones** contra la pila levantada,
con **tres sesiones distintas** (médico entrega, enfermería recibe, admin
observa):

| Qué se defiende | Evidencia |
|---|---|
| El borrador dice de dónde sale y por qué ingresó | Consulta Externa · EMER |
| Un traspaso sin evaluación se rechaza, y dice qué falta | «Falta contenido en: Evaluación» |
| El relleno tampoco cuenta | «Sin novedad» → rechazado |
| Del mismo servicio a sí mismo no es un traspaso | 400 |
| Un traspaso completo se entrega | — |
| **Entregar no mueve ni cierra el episodio** | misma unidad · sigue abierto |
| No hay dos traspasos a la vez sobre el mismo episodio | 409 |
| **Llega a la bandeja del servicio que recibe** | 1 pendiente en Urgencias 24 h |
| Y trae quién lo entrega y desde dónde | Dr. Fernando Castillo desde Consulta Externa |
| Recién entregado no cuenta como vencido | vence a los 30 min |
| **Quien entrega no puede aceptar su propio traspaso** | 400 |
| Otro profesional lo acepta y queda quién lo recibió | Dra. Isabel Ramírez |
| Aceptar dos veces se rechaza | 400 |
| Un traspaso aceptado no se anula | 400 |
| Queda en el historial del episodio | `accepted` |
| Y sale de la bandeja de pendientes | 0 pendientes |

Más **24 pruebas unitarias** del módulo puro.

| Comprobación | Resultado |
|---|---|
| Pruebas unitarias | **1.114 pass, 0 fail** |
| Recorridos E2E | **253 comprobaciones, todo verde** |
| `biome check` sobre lo tocado | Limpio |
| `tsc --noEmit` | Limpio |
| `bun run seed --clean` | Vuelve a completarse |
| En pantalla | Ciclo completo: entregado → bandeja → aceptado → historial, sin errores |

---

## 8. En pantalla

Dos sitios, porque son dos momentos distintos:

**La pestaña «Traspaso» de la atención** — donde se entrega. Al lado de
«Recorrido», que es el traslado, para que la diferencia se vea sin explicarla.
Trae de dónde sale el paciente ya resuelto, el destino, las cuatro casillas de
SBAR con su ayuda, y **avisa de lo que falta antes de enviar** con el mismo
suelo que aplica el servidor. Debajo, el historial de traspasos del episodio
con quién entregó, quién recibió y cuándo.

**«Traspasos recibidos»** — la bandeja del servicio, en el menú clínico. Es de
**servicio y no de persona** a propósito: el paciente llega a planta y lo recibe
quien esté de turno, no quien alguien eligiera media hora antes. Cada tarjeta
trae el SBAR completo —quien recibe no tiene que abrir nada para saber qué
llega—, cuánto lleva esperando, y se marca en ámbar pasados los 30 minutos. Se
refresca sola cada minuto, porque un pendiente envejece.

Anular exige motivo en un diálogo, no en un `prompt`: un traspaso que
desaparece sin explicación deja a la unidad que lo esperaba sin saber si llega
otro.

### Un defecto encontrado al construirla

El desplegable de destino no seleccionaba nada: se abría, se pulsaba la opción
y el estado seguía vacío. El `Select` del proyecto **ya resuelve la etiqueta de
la opción elegida** —se arregló una vez para las 48 pantallas—, y pasarle hijos
al `SelectValue`, como hacía el código antiguo que copié, impedía que la
selección llegara al estado. Corregido aquí y en la bandeja.

---

## 9. Lo que falta
- **Aviso al que recibe.** Los avisos existen (`Avisos a pacientes`), pero un
  traspaso pendiente no dispara ninguno.
- **Traspaso entre turnos.** Esto traspasa entre *servicios*. El relevo de
  guardia —el mismo servicio, otra persona— es otro caso y no está.
- **Vínculo con el traslado.** Hoy son independientes a propósito. Que
  trasladar *proponga* un traspaso es razonable, pero proponerlo no es
  exigirlo, y esa frontera conviene discutirla antes de codificarla.
- **Nada de esto toca las decisiones abiertas** — modelo ED, Manchester,
  preingreso, SoR — y así debe seguir hasta que cierren.
