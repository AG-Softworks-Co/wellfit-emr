# Auditoría · rutas de usuario sin cobertura por pantalla

> **Informe, no implementación.** Encargado tras descubrir que el formulario
> «Nueva atención» **no podía crear ninguna atención** y llevaba así sin que
> nadie lo notara.
>
> Fecha: 2026-09-08.

## El hallazgo de fondo, antes de la lista

**No existe ninguna comprobación E2E que pase por la pantalla.** Los 291 checks
del recorrido son HTTP contra la API: hacen sesión de verdad, hablan con el
servidor de verdad, escriben en la base de verdad. Lo que no hacen es rellenar
un formulario.

Por eso el defecto de «Nueva atención» sobrevivió: el desplegable de clase
estaba conectado al catálogo `GrupoServicios` (01–05) y el servidor valida contra
`AMB/EMER/IMP/OBSENC`. Cada envío se rechazaba. El recorrido clínico creaba
episodios llamando a la API con los valores correctos, así que la API estaba
probada y la pantalla no — y **el hueco quedó tapado justo por lo que parecía
cubrirlo**.

Así que la respuesta a «¿qué rutas están en esa situación?» es, hoy, *todas*. Lo
útil no es la lista completa sino dónde puede repetirse el mismo fallo.

## Dónde puede repetirse: formularios cuyo desplegable no sale del dominio

El fallo concreto fue un desplegable alimentado por **una fuente distinta de la
que el servidor valida**. Revisados todos los formularios que alimentan un
`SearchSelect` desde `ripsReference.listEntries`:

| formulario | catálogo | campo destino | ¿coinciden? |
| --- | --- | --- | --- |
| Nueva atención · vía de ingreso | `ViaIngresoUsuario` | `admissionSource` | sí |
| Nueva atención · causa externa | `RIPSCausaExternaVersion2` | `causeExternalCode` | sí |
| Nueva atención · finalidad | `RIPSFinalidadConsultaVersion2` | `finalidadConsultaCode` | sí |
| Nueva atención · **clase** | `GrupoServicios` | `encounterClass` | **NO — corregido** |
| Diagnósticos · código | `CIE10` | `diagnosis.code` | sí |
| Diagnósticos · certeza | `diagnosis_certainties` (vocabulario interno) | `diagnosisCertainty` | **NO — corregido (0028 el vocabulario, 0033 el nombre)** |
| Procedimientos · CUPS | `CUPSRips` | `cupsCode` | sí |
| Consentimientos · CUPS | `CUPSRips` | procedimiento | sí |
| Unidades de servicio | `Servicios` | `serviceCode` | sí |
| Prescripción · medicamento | `CatalogoCUMs` | catálogo colombiano (declarado) | sí |

**Era un caso único, no una plaga.** Bueno saberlo: significa que la prioridad no
es revisar formularios uno a uno, sino tener cobertura por pantalla de las rutas
principales.

## Lo que sí es sistemático: mapas de etiquetas escritos a mano

`ENCOUNTER_CLASS_LABELS` y `CARE_MODALITY_LABELS` ya se corrigieron (ADR-0001).
Quedan otros escritos a mano, y **uno ya ha divergido**:

`MODALITY_LABELS` existe **dos veces**, en
`agenda/-components/agenda-shared.tsx` y en
`appointments/-components/agenda-model.ts`, sobre el mismo vocabulario. Ya no
dicen lo mismo: una traduce `telemedicina` como «Telemedicina» y la otra como
«Teleconsulta». El mismo cupo se llama distinto según la pantalla.

No es grave por sí solo —ningún dato se corrompe— pero es exactamente la forma
en que empezó el problema de la modalidad del episodio: dos copias de una lista
que nadie obliga a coincidir.

## Un hallazgo que cambia una decisión ya tomada

**La agenda ya tiene modalidad, y ya tiene telesalud dentro.**

`availability_schedule.modality`, `availability_slot.modality` y
`appointment_waitlist.modality` usan `presencial | telemedicina | domiciliaria`.
En la base local hay 1.092 cupos de telemedicina sobre 6.912 — **dato sembrado,
que no prueba que la institución la practique**, igual que el «0 de 29» de la
modalidad no probaba lo contrario. Lo que sí es un hecho es que el vocabulario
existe y está integrado en la agenda.

Esto no lo sabía el ADR-0001, y lo corrige en un punto importante: cuando la
telesalud tenga que llegar al episodio, **el vocabulario no hay que inventarlo ni
preguntarlo** — ya existe en el sistema, es neutro, y no viene de la Resolución
2275/2023. El campo ortogonal del episodio debe derivarse de ahí.

También matiza la pregunta abierta al cliente: no es «¿hacen telesalud?» sino
«la agenda ya la contempla; ¿se está usando, y necesita constar en el episodio y
en el reporte?».

## Lo que hay que decidir (no lo decido yo)

Cobertura por pantalla es un módulo nuevo: un navegador dirigido, en CI, con su
propio mantenimiento. Antes de montarlo hay que elegir alcance. Mi propuesta,
por si sirve de punto de partida — las tres rutas donde un fallo es más caro:

1. **Crear paciente**, porque un error ahí bloquea todo lo demás.
2. **Agendar cita**, porque es el módulo que sale primero.
3. **Abrir y cerrar un episodio**, porque es donde acaban de encenderse dos
   reglas nuevas (D-1, D-2) que la pantalla tiene que saber pedir.

No propongo cubrir las veintitantas rutas: una suite de navegador grande se
vuelve lenta y frágil, y una suite frágil se acaba ignorando, que es peor que no
tenerla.
