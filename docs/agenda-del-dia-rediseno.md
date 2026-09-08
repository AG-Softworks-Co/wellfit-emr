# Agenda del día — rediseño del módulo

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-parrilla-en-linea-actual` |
| Migración | `0019_appointment_arrived_at` |
| Pruebas | 1.090 unitarias · 237 comprobaciones E2E |

---

## 1. Qué estaba mal

La pantalla enseñaba una **lista** de citas ordenadas por hora. Eso sirve para
trabajar una cita —confirmar, marcar llegada, abrir la atención—, pero deja sin
responder casi todo lo que se pregunta delante de una agenda:

| Problema | Consecuencia |
|---|---|
| Todas las citas ocupaban el mismo alto | Una consulta de 20 min y una junta de 2 h se veían iguales |
| Los huecos no se veían | «¿Dónde queda sitio?» no se podía contestar mirando |
| Un bloqueo decía «Bloqueado» y nada más | No se distinguía un almuerzo de una ausencia |
| Los indicadores no llevaban a ninguna parte | Para ver los 3 en sala había que buscarlos a ojo |
| No había forma de buscar sin fecha | «¿Cuándo hay cardiología?» exigía mirar día por día |
| Nada destacaba lo urgente | Una espera de 40 minutos se descubría por la queja |
| Los filtros vivían en memoria | Volver atrás desde el alta devolvía la pantalla en blanco |

---

## 2. La arquitectura

```
                     AGENDA DEL DÍA
                    (una sede, un día)
                            │
       ┌────────────────────┼────────────────────┐
       ▼                    ▼                    ▼
      DÍA            PROFESIONALES        DISPONIBILIDAD
  línea de tiempo    rejilla por          rejilla de
  del complejo       profesional          cupos libres
       │                    │                    │
       └────────────────────┼────────────────────┘
                            ▼
                    DETALLE DE LA CITA
                            │
         ┌──────────┬───────┴───────┬──────────┐
         ▼          ▼               ▼          ▼
      Llegada   Reprogramar     Cancelar   Ver ficha
                                              │
                                              ▼
                                       Historia clínica
```

Fuera de las tres vistas, y accesibles desde la cabecera: **buscar
disponibilidad**, **bloquear horario**, **lista de espera** y **nueva cita**.

---

## 3. El día como línea de tiempo

Un minuto son siempre los mismos píxeles, así que **la duración se lee**. Los
huecos y los bloqueos viven en la misma línea: sin los primeros no se ve dónde
cabe alguien, y sin los segundos un hueco tapado parece libre.

### Carriles

En una sede hay tantas citas simultáneas como profesionales atendiendo. Puestas
una encima de otra se tapan; una detrás de otra dejan de decir a qué hora es
cada una. Se reparten en carriles, y **el denominador es el del grupo, no el
del par**: si A se cruza con B y B con C, los tres comparten la franja aunque
A y C no se toquen. Con otro criterio quedarían huecos y solapes a la vez.

Con cuatro columnas o más el bloque no cabe entero: la etiqueta de estado se
comía el nombre del paciente, así que el estado pasa a ser el icono junto a la
hora — diez píxeles que dicen lo mismo.

### Franjas libres, no cupos sueltos

Una parrilla de 07:00 a 20:00 con citas de media hora son 26 cupos por
profesional: **150 rectángulos idénticos** en una sede de seis, todos con el
mismo botón. Es exactamente el ruido que impide ver lo que se busca mirando
huecos.

Los cupos seguidos del mismo profesional se juntan en una franja —*«07:00–12:00
· 10 cupos»*— y al reservar se vuelve al cupo concreto, que es lo que el
servidor entiende. Un minuto de margen entre cupos no parte la franja: ese
margen es del propio cupo, no un descanso.

### Descansar no es lo mismo que no trabajar

| Estado | Qué significa | Qué se puede hacer |
|---|---|---|
| Pausa | Dentro de la jornada, sin cupo | Abrir un sobrecupo |
| No disponible | Fuera de la jornada | Nada |

---

## 4. Indicadores que filtran

Ocho tarjetas: **Total, Por confirmar, Confirmadas, En sala, Atendidas, No
asistió, Canceladas** y **Disponibles**. Pulsar una deja en la agenda
exactamente lo que esa tarjeta cuenta; volver a pulsarla lo deshace.

«Disponibles» no es un estado de cita: es la pregunta contraria —dónde queda
sitio—, y por eso su número sale de la parrilla y no de la lista de citas.

---

## 5. Accesibilidad: el color no manda

Cada estado lleva **color, icono y palabra**. Quien no distingue verde de
naranja lee la agenda igual, y una impresión en blanco y negro también.

| Estado | Color | Icono |
|---|---|---|
| Programada | Azul | reloj |
| Confirmada | Verde | visto |
| En sala | Morado | persona con visto |
| Atendida | Turquesa | visto en círculo |
| No asistió | Naranja | persona con aspa |
| Cancelada | Gris | aspa |

---

## 6. Buscar el próximo hueco

La agenda del día contesta *qué pasa hoy*; la rejilla, *quién tiene hueco hoy*.
Ninguna contesta la pregunta que entra por teléfono, que **no trae fecha**:
«necesito cardiología, ¿cuándo hay?». Ahí la fecha es el resultado.

Se busca en un periodo —ese día, esa semana, ese mes— porque decir «hoy no hay»
sin ofrecer el próximo hueco obliga a repetir la consulta día por día. La
duración pedida se aplica sobre los cupos publicados: la parrilla los publica
de un tamaño fijo, así que pedir 45 minutos es quedarse con los que ya duran
eso o más. Filtrarlo en el servidor obligaría a inventar cupos que no existen.

Elegir un resultado lleva al alta de admisión **con todo precargado**. No se
abre un formulario propio: el de admisión ya comprueba cruces, sugiere primera
vez o control, permite sobrecupo con justificación y emite el comprobante.

---

## 7. Alertas operativas

Pocas frases, las urgentes primero, **nunca más de cuatro**: una lista larga de
avisos se vuelve adorno y entonces el aviso que importa tampoco se lee.

- Pacientes que llevan más de 15 minutos esperando, y cuánto el que más.
- Profesionales con ausencia registrada hoy — **una línea por profesional**,
  aunque la ausencia bloquee veinte cupos.
- Consultorios con franjas bloqueadas.
- Especialidades con cupos libres de sobra: la única que avisa de una
  oportunidad y no de un problema.

### El dato que faltaba

Medir la espera pedía algo que el modelo no guardaba. El estado decía «en sala»
pero no **desde cuándo**, y la hora de la cita no sirve: un paciente puede
llegar media hora antes o veinte minutos tarde.

Registrar llegada sella ahora la hora (`appointment.arrived_at`). Marcarla dos
veces lo rechaza la máquina de estados, y **atender no borra el sello**: si se
borrara, el tiempo de espera solo existiría mientras el paciente espera y no
serviría para medir nada después.

---

## 8. La sede es el marco, no un filtro más

Toda la pantalla —profesionales, especialidades, consultorios, cupos y
bloqueos— es de **una sola sede**. Sin decirlo, un número bajo se lee como «hoy
hay poco trabajo» cuando en realidad se está mirando el policlínico y no el
hospital. Por eso el selector lleva el distintivo **● Sede activa**.

---

## 9. El estado vive en la URL

```
/agenda/admision?siteId=…&date=2026-09-05&view=dia&status=arrived
```

Desde que pulsar un hueco lleva a agendar, volver atrás devolvía la pantalla en
blanco. Además, la agenda de un día concreto se puede pasar por chat como un
enlace.

---

## 10. Comprobado

Recorrido E2E `agenda-day-console` — **12 comprobaciones** contra la pila
levantada:

| Qué se defiende | Evidencia |
|---|---|
| La cita trae documento y fecha de nacimiento | 10 citas |
| Y dice si es presencial o teleconsulta | presencial, telemedicina |
| Los indicadores suman el total | 10 de 10 |
| **Registrar llegada sella la hora** | sello con la hora real |
| Marcar llegada dos veces se rechaza | 400 |
| **Atender no borra la hora de llegada** | la espera queda registrada |
| El bloqueo llega a la agenda del día | 14 cupos |
| **Y dice su motivo, no solo que está bloqueado** | «Capacitación institucional» |
| El tipo de bloqueo viaja con él | `training` |
| Un cupo bloqueado no se ofrece como reservable | — |
| La búsqueda encuentra huecos en dos semanas | 100 |
| Acotar por especialidad devuelve solo esa | — |
| Los huecos vienen ordenados en el tiempo | — |
| Una especialidad sin agenda devuelve lista vacía | no un error |

Más **38 pruebas unitarias** de los tres módulos puros nuevos: reparto en
carriles, fusión de cupos contiguos y alertas del día.

| Comprobación | Resultado |
|---|---|
| Pruebas unitarias | **1.090 pass, 0 fail** |
| Recorridos E2E | **237 comprobaciones, todo verde** |
| `biome check` sobre lo tocado | Limpio |
| `tsc --noEmit` en `packages/api` y `apps/web` | Limpio |
| `bun run build` | Correcto |
| En pantalla | Sin errores de consola, con datos reales |

---

## 11. Lo que quedó fuera, y por qué

**No existe en el modelo:**

- **Número de historia clínica.** El mockup enseña «HC 102455». La tabla
  `patient` no guarda ese número: tiene tipo y número de documento. No se
  inventó; el detalle muestra documento y edad.

**Existen como pantalla propia, y el flujo lleva a ellas** — reprogramar,
cancelar, bloquear horario, lista de espera, buscar y seleccionar paciente,
agendar cita. No se duplicaron dentro de la agenda del día: dos formularios
para la misma regla son dos sitios donde arreglarla.

**Pendiente:**

- **Filtros avanzados en un panel.** Hoy los cuatro filtros principales están
  en la barra; estado, modalidad, tipo de atención y rango horario todavía no
  se pueden combinar desde ahí.
- **Vista dedicada de móvil y tablet.** La pantalla responde y hace scroll,
  pero la línea de tiempo no se convierte aún en la lista vertical
  profesional → horario → cita que pide un teléfono.
- **Editar cita y enviar recordatorio** como acciones del panel de detalle.
  Los avisos existen en `Avisos a pacientes`, pero no se disparan desde aquí.
- **Vista de mes** en el calendario maestro.
- **Agenda propia del consultorio**: el cruce de horarios se valida por
  profesional, no por sala.
- **Varias sedes a la vez**: se mira una sede por vez, deliberadamente.
