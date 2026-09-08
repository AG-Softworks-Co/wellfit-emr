# Auditoría · entidades con más de un camino de escritura

> **Informe, no implementación.** Encargado tras encontrar que `encounter`
> tenía dos puertas de creación y solo una guardia (ADR-0001). La pregunta que
> responde: ¿dónde más pasa lo mismo?
>
> Fecha: 2026-09-08. Alcance: `packages/api/src`, excluidos ficheros de prueba.
> Método: escrituras directas (`.insert(tabla)` / `.update(tabla)`) por entidad,
> y lectura de qué comprueba cada camino.

## Cómo leer esto

Que una entidad tenga varias puertas **no es por sí solo un defecto**. Lo es
cuando las puertas no comprueban lo mismo, porque entonces la regla que se
escribe en una se puede saltar por la otra, y nadie se entera hasta que alguien
cuenta filas.

`seed.ts` aparece en casi todas y **no se cuenta como hallazgo**: construye una
base de demostración entera, incluidos estados históricos que ningún flujo de la
aplicación puede producir, y solo escribe en bases locales. Está declarado como
excepción en `encounter-creation.guard.test.ts`.

---

## H-A · La cita se puede crear sin pasar por la agenda · **el más grave**

| puerta | comprueba |
| --- | --- |
| `scheduling` (reserva de cupo) | disponibilidad, cruces, consumo del cupo, transiciones de estado |
| `waitlist` (promoción desde lista de espera) | pasa por el cupo |
| **`appointments.create`** | **permisos y alcance de sede, y nada más** |

`appointments.create` inserta la cita directamente con `status: "scheduled"`:
no mira si hay cupo, no comprueba cruces con otra cita del mismo profesional, y
no consume nada de la parrilla.

Por qué importa: toda la agenda —cupos, sobrecupo con motivo, feriados,
bloqueos, lista de espera— es un sistema de reglas construido para que dos
pacientes no coincidan y para que la capacidad publicada sea real. Esta puerta
lo rodea entero. Dos pacientes citados a las 09:00 con el mismo médico es
exactamente el defecto que se corrigió en el editor de parrilla en septiembre, y
que aquí sigue alcanzable por otro camino.

**Estado de la evidencia:** confirmado leyendo el código, **no ejercitado** con
una petición real. Antes de arreglarlo hay que comprobar (a) si algún cliente lo
usa hoy, y (b) si existe un caso legítimo — por ejemplo registrar a posteriori
una cita que se pactó por teléfono fuera de la parrilla. Si lo hay, la puerta no
sobra: le falta la guardia y probablemente un motivo tipificado, como el
sobrecupo.

---

## H-B · Las barreras clínicas se aplican dos veces, escritas por separado

`ai/agent.ts` y `routers/medication-orders.ts` crean prescripciones por caminos
distintos.

**La buena noticia:** las tres reglas de seguridad —R—08 alergia, R—09
interacción, R—10 dosis máxima— son funciones puras (`checkAllergies`,
`checkInteractions`, `checkMaxDose`) y **las dos puertas las llaman**. No hay
ninguna prescripción que se salte las comprobaciones.

**El problema:** lo compartido son las reglas, no su aplicación. El agente tiene
su propio orquestador (`runPrescriptionBarriers`, definido dentro de
`ai/agent.ts` y usado solo allí) y el router tiene el suyo. Cada uno decide por
su cuenta qué bloquea, qué avisa y qué se escribe en las columnas de resultado.

Una barrera nueva —R—11, la que sea— se añadiría al router y **no llegaría al
agente**. Es la misma forma del problema de `encounter`, un paso más tarde: allí
faltaba la guardia, aquí está duplicada. Duplicada envejece peor que ausente,
porque parece resuelta.

---

## H-C · Cerrar un episodio también tiene dos puertas

| puerta | comprueba |
| --- | --- |
| `discharge` (alta) | financiador (D-1), diagnóstico principal (D-2), destino de egreso, cierra las participaciones abiertas |
| **`encounters.close`** | **nada de eso** |

Es la puerta que usaba el seed, y por eso la siembra producía tres estados
imposibles en cada arranque limpio: 24 episodios cerrados sin financiador, 2 sin
diagnóstico principal, 24 participaciones abiertas en atenciones terminadas.

Se arregló el seed —ahora la base nace con cero incumplimientos— pero **la
puerta sigue ahí**, y las invariantes de dominio la vigilan por detrás: si
alguien la cruza, `bun run invariants` se pone rojo. Eso es una red, no una
guardia.

Es el candidato natural al mismo tratamiento que la creación: un
`closeEncounterRecord` por el que pasen las dos, con la prueba de ruta única.

---

## H-D · `encounterLocation`, `medicationDispense`, `coverage`, `observation`

Una sola puerta de aplicación cada una, más `seed.ts`. **Sin hallazgo.**

`diagnosis` y `procedureRecord` tienen dos —el router clínico y el agente de
IA— pero el agente **sí valida contra el catálogo** (`validateRipsCode`) igual
que el router. Comparten la comprobación que importa; queda anotado como
convención no forzada, no como defecto.

---

## Lo que no cubre esta auditoría

- **SQL crudo.** Se buscaron escrituras del ORM. Un `INSERT` literal contra una
  tabla del dominio no aparecería aquí — aunque tampoco aparece en el código
  activo hoy.
- **Actualizaciones parciales.** Se contaron los `.update()` pero no se auditó
  qué campo toca cada uno. Un `update` que cambia `status` sin pasar por la
  máquina de transiciones sería el mismo problema con otra cara, y merece una
  pasada propia.
- **Si alguna de estas puertas se usa hoy.** Es lectura de código, no de tráfico.
  Para H-A en particular, saberlo cambia si el arreglo es cerrar la puerta o
  ponerle guardia.

## Orden sugerido

1. **H-A**, por gravedad: es el único donde una puerta sin guardia puede
   producir daño visible a un paciente (dos citados a la vez).
2. **H-C**, por baratura: la simetría con la creación ya está escrita y el
   patrón está probado.
3. **H-B**, por deuda: no hay riesgo hoy, pero es el que más caro se vuelve con
   cada barrera nueva.
