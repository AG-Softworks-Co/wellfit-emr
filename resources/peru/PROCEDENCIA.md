# Padrones oficiales peruanos — de dónde salió cada fila

Este directorio existe para que nadie tenga que creerse el dato. Cada catálogo
tiene aquí su **fichero oficial tal como lo publica la autoridad** (en
`origen/`) y su versión normalizada que es la que carga el sistema.

**La regla que ordena esto:** no se transcribe un código de memoria ni se
completa un padrón «a ojo». Un código sintético pasa las validaciones y llega
al regulador; por eso lo que no está en el fichero oficial no está en la base.
Si un padrón no se pudo obtener, se declara como hueco en
[`docs/regulatory/peru/legal-gaps.md`](../../docs/regulatory/peru/legal-gaps.md)
en vez de rellenarse.

## Forma común

Los cinco padrones son **árboles** —alguno de un solo nivel— así que se
normalizan a la misma forma y los carga el mismo código:

```
code ; level ; parent_code ; name ; extra
```

`parent_code` vacío significa raíz. `extra` lleva el único dato adicional que
cada padrón trae y merece conservarse.

## Qué hay, y de dónde

### UBIGEO — `ubigeo-inei-2022.csv`

| | |
|---|---|
| Autoridad | Instituto Nacional de Estadística e Informática (INEI) |
| Fuente | `https://www.inei.gob.pe/media/DATOS_ABIERTOS/UBIGEOS/UBIGEOS_2022_1891_distritos.zip` |
| Publicado en | Plataforma Nacional de Datos Abiertos, dataset «Ubigeos (Códigos de Ubicación Geográfica)» |
| Licencia | Open Data Commons Open Database License (ODbL) |
| Descargado | 2026-09-09 |
| sha256 del original | `d0ea9598a15c6fcb33bdeb8d81a84494403f37075a2f9f102b40868204f155c5` |
| Contenido | **25 departamentos · 196 provincias · 1.891 distritos** (2.112 filas) |

Niveles: `department` (2 dígitos) → `province` (4) → `district` (6). `extra`
lleva la capital legal del distrito.

Cierra **GAP-GEO-001**. Sustituye a `Municipio` de SISPRO, cuyos 1.124
municipios son colombianos y no existen en Perú.

> **Los nombres van tal cual los publica el INEI: en mayúsculas y sin tildes.**
> No se les añaden acentos aquí — «ANCASH» es lo que dice el padrón — y la
> presentación se resuelve en la pantalla. Corregir la ortografía del dato
> oficial es empezar a editarlo.

### Procedimientos — `cpms-rm550-2023.csv`

| | |
|---|---|
| Autoridad | Ministerio de Salud (MINSA) |
| Norma | Catálogo de Procedimientos Médicos y Sanitarios del Sector Salud, **RM 550-2023/MINSA** (D.S. 024-2005-SA lo creó) |
| Fuente | REUNIS — `https://files.minsa.gob.pe/s/dKEnmyJcG5HXCHK` |
| Descargado | 2026-09-09 (anexo vigente al 01-06-2026) |
| sha256 del original | `ef26e92be09948ab883fb37bc347fec6b2f1d0d7166d4932a268ea84985b2ad6` |
| Contenido | 4 grupos · 17 secciones · 113 subsecciones · **11.945 procedimientos** (12.079 filas) |

Niveles: `group` → `section` → `subsection` → `procedure`.

Sustituye a `CUPSRips` (13.640 procedimientos colombianos). Es de uso
**obligatorio** para toda IPRESS e IAFAS del país, públicas y privadas.

### Diagnósticos — `cie10-minsa.csv`

| | |
|---|---|
| Autoridad | MINSA (adopción nacional de la CIE-10 de la OMS) |
| Fuente | REUNIS — `https://files.minsa.gob.pe/s/szimSEZTwFrQR25` («CIE-10 MINSA – Excel») |
| Descargado | 2026-09-09 |
| sha256 del original | `072fe2c4f05404281f76b661d8f4ca590a581528ae760d775347421f42d15dbe` |
| Contenido | 22 capítulos · 210 grupos · 2.051 categorías · **12.639 subcategorías** (14.922 filas) |

Niveles: `chapter` → `group` → `category` → `subcategory`.

Sustituye a la tabla `CIE10` de SISPRO (12.634 entradas). **La clasificación es
la misma de la OMS**; lo que cambia es de quién se toma la lista vigente y qué
códigos declara en uso el país — ver RM 447-2024, que fija altas y ceses de
códigos.

### Países — `paises-iso3166.csv`

| | |
|---|---|
| Autoridad | ISO 3166-1 |
| Contenido | 249 países; `extra` lleva los códigos alfa-2 y alfa-3 |
| Estado | **provisional** |

Un solo nivel: `country`, con el código numérico ISO. Es la nacionalidad y el
país de nacimiento del paciente.

> **Por qué provisional si la norma es internacional.** El contenido es
> correcto —ISO 3166 no cambia de un país a otro— pero **la vía no lo es**: la
> lista se extrajo del catálogo que hacía de puente, no de la publicación de
> ISO, así que no hay original propio contra el que cruzarla. Provisional no
> significa «dudoso»: significa «no verificable desde aquí».

### Principios activos — `sustancias-atc.csv`

| | |
|---|---|
| Autoridad | OMS, clasificación ATC |
| Contenido | **2.105 sustancias** con su código ATC y su Denominación Común Internacional |
| Estado | **provisional** — `GAP-MED-001` |

Un solo nivel: `substance`. Es lo que sostiene las tres barreras clínicas
—alergia, interacción y techo de dosis—, que razonan sobre el principio activo y
no sobre la marca. Los grupos de cuarto nivel (`J01C`) se derivan recortando el
código, no se almacenan.

Sustituye a las 165.949 presentaciones del CUM colombiano. **Lo que se sustituyó
es el listado, no la barrera:** el ATC es internacional, así que la comprobación
de alergia funcionaba y sigue funcionando.

> **Qué tiene de provisional.** La clasificación es de la OMS; **qué sustancias
> trae esta lista** no. Son las que conocía el catálogo puente, que reflejaba el
> mercado colombiano, no el petitorio peruano de DIGEMID. Fuera de esta lista el
> sistema responde «no se comprobó», nunca «no hay problema».

## Cómo se regeneran

Los normalizados de UBIGEO, CPMS y CIE-10 se derivaron **una vez** de los
ficheros de `origen/` y están versionados. No hay un comando que los reconstruya:
leer un `.xlsx` exigiría una dependencia que el resto del sistema no necesita, y
un padrón oficial no cambia lo bastante como para justificarla.

Para actualizarlos: descargar el original de la URL de arriba, comprobar que su
sha256 **difiere** del anotado —si coincide, la autoridad no ha publicado nada
nuevo—, normalizarlo a la forma común, y actualizar aquí el checksum, la fecha y
las cifras. Las cifras están fijadas en `peru-catalogs.test.ts`, así que un
padrón que cambia de tamaño **rompe las pruebas** en vez de cambiar en silencio.

`bun run sync-peru-catalogs` carga en la base lo que hay en estos CSV. No
descarga nada.

Los de países y sustancias no tienen original que reprocesar: se derivaron del
catálogo puente y se sustituirán enteros cuando lleguen sus padrones.

## Lo que aquí no está, y por qué

| Padrón | Autoridad | Estado |
|---|---|---|
| **RENIPRESS** (prestadores) | SUSALUD | `datos.susalud.gob.pe` y `portal.susalud.gob.pe` no respondieron: tiempo de espera agotado en los tres hosts probados. **GAP-SUS-002** |
| **IAFAS** (financiadores) | SUSALUD | íd. Los pagadores se cotejan contra el **esquema** de financiamiento, no contra la aseguradora. **GAP-FIN-001** |
| **Productos farmacéuticos** | DIGEMID | El observatorio y el registro sanitario devuelven 403; el PNUME solo se publica como PDF de resolución ministerial. **GAP-MED-001** |
| **Formas farmacéuticas** | DIGEMID | Publicadas solo como PDF. Se usa un vocabulario interno declarado, con códigos en palabras. **GAP-MED-002** |

Ninguno se rellena a mano. El sistema funciona sin ellos y **dice que le
faltan**, que es la única postura que no engaña a quien lo usa.
