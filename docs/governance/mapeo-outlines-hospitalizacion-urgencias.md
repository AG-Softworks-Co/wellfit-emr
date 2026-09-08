# Los outlines de Hospitalización y Urgencias, contra lo que ya tenemos

| Campo | Valor |
|-------|--------|
| Fecha | 2026-09-08 |
| Origen del esqueleto | Índices steward SYS-007 (Urgencias) y SYS-008 (Hospitalización), comunicados por dirección |
| Qué es este documento | Un **mapeo**, no una adopción |

---

## Antes de nada: qué es y qué no es esto

Los outlines que llegaron son **esqueletos de documentación**, y así se
comunicaron: *«no sustituye stewardship publicado ni decisiones SME cerradas»*.
Este documento los cruza contra el código que ya existe aquí para tres cosas:

1. Saber **qué de ese índice ya está construido** y dónde vive.
2. Saber **dónde el índice choca con una decisión que ya tomamos**, para no
   descubrirlo cuando el cambio cueste una migración.
3. Separar lo que **se puede seguir construyendo hoy** de lo que hay que dejar
   abierto hasta que haya decisión SME.

**No se copia texto de esos documentos ni se mergea su repositorio.** Se usan
como guía de temas, que es exactamente para lo que se compartieron.

Aviso de procedencia: aquí no se ha leído el contenido de SYS-007 ni SYS-008,
solo el índice de secciones comunicado. Todo lo que sigue sobre *nuestro* lado
está verificado contra el código; todo lo que se dice del lado del outline es
lo que el índice enumera, sin suponerle contenido.

---

## 1. Urgencias (SYS-007) — qué tenemos

| Sección del outline | Estado aquí | Dónde |
|---|---|---|
| Spine llegada → disposición → handoff | **Parcial** | `routers/emergency.ts`: `assessTriage`, `queue`, `startCare`, `census`, `history` |
| Regla HOST cola/ticket | **Construido, y del lado correcto** | `clinical/triage.ts` + `emergency.queue` |
| Stub catálogo tiposalida | **Construido como stub declarado** | `config/master-data/discharge-destinations.v0.yaml` |
| Pack FHIR (scaffolding de decisiones) | **Parcial** | `encounter.encounter_class` = AMB/EMER/IMP/OBSENC |
| Handoff compartido con hospitalización | **No existe como artefacto** | — |

### 1.1 La cola ya no se apoya en `Appointment`

La decisión abierta dice **«ownership de cola — no colapsar a Appointment»**.
Aquí ya está resuelta en esa dirección, y conviene dejarlo escrito porque es la
clase de cosa que se deshace sin querer:

La cola de urgencias sale de `triage_assessment` unido a `encounter`, ordenada
por prioridad y luego por llegada, con el objetivo de atención calculado. **No
toca la tabla `appointment` en ningún punto.** Una cita es un compromiso
acordado con antelación; una cola de urgencias es un orden de atención que
depende de la gravedad. Colapsarlas obligaría a inventar una cita para alguien
que llegó sin ninguna.

Esto se mantiene solo mientras nadie lo toque, así que es candidato a fijarse
como invariante (ver §5).

### 1.2 El triaje es peruano de 4 prioridades, no Manchester

**Este es el choque más caro del cruce.**

| | Nuestro modelo | Lo que el outline deja abierto |
|---|---|---|
| Escala | 4 prioridades (I–IV) | Manchester (5 niveles) + binding FHIR |
| Tiempos | I sin tiempo (inmediata), II 15′, III 60′, IV 180′ | Por decidir |
| Estado | Construido, probado y en producción del demo | Decisión P0 **abierta** |

`clinical/triage.ts` ya declara que los tiempos son **objetivos operativos del
producto y no una cifra normativa**, y remite a `GAP-EMG-001`. Esa parte está
bien planteada, pero al cruzarla apareció un defecto: **ese gap estaba citado
en el código y no existía en el registro**. Un gap que solo vive en un
comentario no lo ve quien revisa la lista de pendientes legales, que es
justamente para lo que existe la lista. Queda registrado con este cruce, e
incluye la decisión Manchester como lo que bloquea.

Lo que no está previsto es el cambio de **escala**. Si la decisión SME cierra
en Manchester, esto no es un cambio de etiquetas:

- `triage_assessment.priority` guarda `I|II|III|IV` — hay filas escritas.
- El orden de cola y el cálculo de incumplimiento dependen de esos cuatro.
- Los recorridos E2E de urgencias fijan esos valores.
- El binding FHIR de Manchester es un `ValueSet` distinto.

**Recomendación:** no migrar nada hasta que la decisión se cierre, y **no
seguir construyendo encima de la escala de cuatro** (nuevos informes, nuevos
indicadores) mientras siga abierta. Lo que sí conviene hacer ya es aislar la
escala detrás del módulo puro que ya existe, para que el día que cambie no haya
que tocar el router ni la pantalla. Hoy `triage.ts` ya es ese sitio.

### 1.3 «Disposición» no existe como concepto

El spine del outline es **llegada → disposición → handoff**. Aquí hay llegada
(triaje) y hay salida, pero la salida se resuelve por dos caminos distintos y
ninguno se llama disposición:

- **Alta** — `routers/discharge.ts`, que cierra el episodio.
- **Traslado a hospitalización** — `routers/encounter-locations.ts`, que **no**
  lo cierra (invariante R—02).

Funciona, pero no hay un momento único que registre *qué se decidió con este
paciente en urgencias*. Es exactamente lo que el outline llama disposición.
Antes de construirlo hay que saber si «disposición» es un registro propio o una
lectura de los dos caminos que ya existen — y eso depende del modelo ED, que
está abierto.

---

## 2. Hospitalización (SYS-008) — qué tenemos

| Sección del outline | Estado aquí | Dónde |
|---|---|---|
| Spine de proceso (SP-01..10) | **Parcial** | ingreso, traslado, censo y alta existen; el spine como tal no está descrito |
| Pack FHIR (DRAFT → steward) | **Parcial, con una decisión ya tomada** | `encounter_class` separado de `service_group_code` |
| Preingreso / handoff ED→ward | **No existe** | — |
| Hospital de día | **No existe como flujo** | `OBSENC` existe como clase |
| Nursing vs documentación médica (SoR) | **No resuelto** | `encounter_type` = `clinical\|documentary` |
| Mapa de qué actualizar en monorepo / Perú | **Existe otro equivalente** | `docs/regulatory/peru/legal-gaps.md` |

### 2.1 Una decisión FHIR que aquí ya está tomada

El pack FHIR del outline va camino DRAFT → steward. Sobre una cosa aquí ya hay
decisión, tomada con motivo escrito, y conviene que llegue a esa conversación
en vez de volver a discutirse:

**`encounter_class` y `service_group_code` son columnas distintas.** Antes eran
la misma, y por eso llevaba dos vocabularios según quién escribiera: el alta y
el traslado ponían clases FHIR, y la creación validaba contra el catálogo RIPS.
Separarlas es lo que permite que las dos sean correctas a la vez.

De ahí sale la invariante **R—04: la admisión es un servicio, no un tipo de
episodio.** Hospitalizar no crea un episodio de otra naturaleza: es un traslado
a una unidad de otro nivel sobre **el mismo episodio**, y las pruebas rechazan
`ADMISION`, `HOSPITALIZACION` e `INGRESO` como clase. Si el pack FHIR del
outline propusiera lo contrario, es una contradicción que hay que resolver
antes y no después.

### 2.2 Preingreso no existe, y no se va a inventar

El outline lo trae como sección propia y la decisión funcional **FH-D1 está
abierta**. Aquí no hay ningún concepto de preingreso: un episodio empieza
cuando empieza. Construirlo ahora significaría fijar en el modelo una respuesta
a una pregunta que nadie ha cerrado — qué es un preingreso, si reserva cama, si
caduca, si genera episodio.

**No se construye hasta que FH-D1 cierre.**

### 2.3 El handoff ED→ward es donde más se puede perder

Es la única sección que aparece en **los dos** outlines, lo cual tiene sentido:
es el punto donde un paciente cambia de servicio y de responsable.

Aquí el mecanismo existe —el traslado de `encounter-locations.ts`, con su
invariante R—02 y su prueba de que el episodio no se cierra— pero **el handoff
no es el traslado**. El traslado mueve la cama; el handoff traspasa la
responsabilidad clínica y lo que el que recibe necesita saber. Hoy eso no queda
registrado en ninguna parte: se pierde entre la nota de urgencias y la primera
evolución de planta.

Es construible sin esperar a nadie —no depende del modelo ED ni de Manchester—
y es de las cosas que más daño evitan. Candidato claro a lo siguiente.

### 2.4 Nursing vs documentación médica (SoR)

Tenemos `encounter_type` con `clinical | documentary`, que separa el episodio
asistencial del episodio meramente documental. **No es lo mismo** que separar
el sistema de registro de enfermería del de la documentación médica, que es lo
que la sección plantea.

Hoy: enfermería tiene permisos casi de médico y **ninguna pantalla propia** —
ni triage como flujo, ni signos vitales, ni registro de administración de
medicamentos (la tabla existe, la UI no). Está anotado en
`docs/cierre-brechas-mvp.md`. Un SoR por disciplina se decide antes de construir
esas pantallas, no después.

---

## 3. Lo que el outline pide y aquí ya está resuelto

Vale la pena que suba a esa conversación, porque son decisiones con motivo
escrito y pruebas que las fijan:

| Tema | Nuestra postura | Fijado por |
|---|---|---|
| La cola de urgencias no es una cita | Tablas distintas, sin `appointment` en el camino | `emergency.queue` |
| Un traslado nunca cierra un episodio | El contrato ni siquiera expone un campo capaz de cerrarlo | R—02 + E2E |
| Hospitalizar no cambia la naturaleza del episodio | `encounter_class` ≠ destino administrativo | R—04 + 7 pruebas |
| El alta es terminal y distinta del traslado | Columnas del episodio, no de la ubicación | R—02 |
| Códigos oficiales que no se conocen no se inventan | `official_code: null` + `PROVISIONAL_REVIEW` + GAP abierto | catálogos v0 |

Ese último punto es la misma disciplina que dirección pide con «no tratar como
canon»: aquí ya se aplica y tiene su registro en
`docs/regulatory/peru/legal-gaps.md`, con trece GAPs abiertos —uno de ellos
añadido por este cruce—, cada uno con dueño y con qué bloquea.

---

## 4. Adaptación normativa Perú: dónde estamos de verdad

Dirección lo deja como **ownership de producto/docs, no cerrado**. Conviene ser
exacto sobre el estado real, porque es fácil sobrestimarlo:

- La **identidad, geografía, financiamiento y colegiaturas** peruanas están
  canonizadas en catálogos `v0` con los **nombres** verificables y los
  **códigos oficiales en null**. Sirven para admitir un paciente; **no** para
  reportar.
- Todo el stack **RIPS/SISPRO/FEV es colombiano** —34 tablas de catálogo, ~284k
  filas, un generador y un validador— y está deliberadamente intacto y
  etiquetado como extranjero (`GAP-REP-001`). Inventar un equivalente peruano
  emitiría archivos que ninguna autoridad acepta, que es peor que un stack
  claramente marcado como ajeno.
- **No hay** obligación de reporte peruana implementada. Ninguna.

Es decir: la adaptación está **empezada y honestamente etiquetada**, no hecha.

---

## 5. Qué se puede hacer ya, y qué no

### Hecho al hacer este cruce

- **`GAP-EMG-001` registrado.** Estaba citado en `triage.ts` y no figuraba en
  `legal-gaps.md`. Ahora consta, con la decisión Manchester anotada como lo que
  bloquea cualquier migración de la escala.

### Se puede, sin esperar a nadie

1. ~~**Handoff ED→ward** como artefacto propio (§2.3).~~ **Construido** — el
   circuito entero está en el servidor y probado:
   [`clinical-handoff-ed-ward.md`](../clinical-handoff-ed-ward.md). Falta la
   pantalla.
2. **Fijar como invariante que la cola de urgencias no se apoya en citas**
   (§1.1). Hoy es cierto por construcción, no por prueba; una invariante con
   recorrido lo protege de deshacerse sin querer.
3. **Describir nuestro spine de hospitalización** con lo que ya existe —
   ingreso, traslado, censo, alta— para poder cruzarlo con SP-01..10 sección a
   sección en vez de por título.
4. **Pantallas de enfermería** que no dependan del SoR: signos vitales y
   administración de medicamentos ya tienen modelo.

### No se debe, hasta que cierre la decisión

| Bloqueado por | No construir |
|---|---|
| Triaje Manchester (P0) | Informes, indicadores o migraciones sobre la escala de 4 |
| Preingreso FH-D1 | Cualquier modelo de preingreso o reserva de cama |
| Modelo ED (E3/E7) | «Disposición» como registro propio |
| SoR nursing vs médico | La estructura de la documentación de enfermería |
| Ownership Perú | Cualquier emisión que se presente como conforme |

### Sobre el issue #23 (legal) y los repositorios

Dirección dice que **no bloquea merges de ingeniería** porque no es un
clearance legal. Aquí no cambia nada: seguimos en nuestro repositorio, sin
mergear el suyo, y usamos los outlines como índice de temas. Lo que sí conviene
es que **nuestros GAPs y el issue #23 no se dupliquen**: si cubren lo mismo, uno
de los dos debería apuntar al otro en vez de mantener dos listas que se
desincronizan.

---

## 6. Lo que no puedo evaluar

Para ser útil hay que decir también dónde este mapeo no llega:

- **Contradicciones E3/E7 del modelo ED.** El índice las nombra; no he visto
  esos documentos, así que no sé qué se contradice ni si nuestro modelo cae de
  un lado o del otro.
- **SP-01..10.** Sé que son diez pasos; no sé cuáles. El cruce de §2 es por
  concepto, no por paso.
- **El contenido del pack FHIR.** Solo puedo comparar contra lo que ya
  decidimos (§2.1). Si el pack propone otra cosa, se verá al leerlo.

Con los documentos delante, el cruce se puede cerrar sección a sección.
