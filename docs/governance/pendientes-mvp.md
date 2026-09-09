# Lo que falta — IBT HIS Platform

Inventario único de lo pendiente, al **8 de septiembre de 2026**. Existe porque
lo pendiente estaba repartido entre la auditoría, el registro de riesgos y las
brechas legales, y quien preguntaba «¿qué falta?» tenía que leer tres documentos
y cruzarlos a mano.

La única división que importa aquí es **quién desbloquea cada cosa**. Un elemento
que espera la firma de un farmacéutico y otro que espera media hora de código no
son el mismo tipo de pendiente, y mezclarlos hace que el primero parezca trabajo
atrasado cuando no lo es.

Estado del sistema hoy: **1.221 pruebas en verde**, 296 comprobaciones E2E, 10
recorridos por pantalla, las diez invariantes clínicas verificadas bajo ataque
por la API, **nueve invariantes de dominio** ejecutables contra cualquier base, y
cadena de auditoría con hash encadenado.

---

## 1. Bloqueado fuera del equipo

Nada de esto se resuelve escribiendo código. Se resuelve con una fuente oficial,
una firma o una decisión de programa. **Inventar el dato sería peor que no
tenerlo**, porque un código falso pasa las validaciones y llega al regulador.

| # | Qué falta | Quién lo desbloquea | Consecuencia mientras tanto |
|---|-----------|---------------------|------------------------------|
| 1 | **Firma farmacéutica de los catálogos de interacciones y de dosis máximas** (`GAP-PHARM-002`) | Farmacia o dirección médica | Los mecanismos R—09 y R—10 funcionan, pero son once parejas de interacción y quince techos de dosis, todos con `reviewedBy: null`. Fuera de lo declarado la respuesta es «no se comprobó», nunca «no hay problema» |
| 2 | **Padrón INEI de provincias y distritos** (`GAP-GEO-001`) | Archivo legal del programa + Operaciones | La dirección del paciente no baja de departamento. Ningún reporte territorial es posible |
| 3 | **Códigos MINSA de tipo de documento** (`GAP-ID-001`) | Legal | Los nombres son verificables y bastan para admitir; `minsa_code` es null en todos. Ningún reporte MINSA puede declararse correcto |
| 4 | **Códigos SUSALUD de régimen de financiamiento** (`GAP-FIN-001`) | Legal + Facturación | Igual que el anterior, en cobertura y facturación |
| 5 | **Qué sustituye a RIPS como obligación peruana** (`GAP-REP-001`) | Legal + Comité | Las 34 tablas RIPS son regulación **colombiana**, etiquetada como tal a propósito. Nada del camino de admisión depende ya de ellas |
| 6 | **Verificación de colegiatura vigente** (`GAP-PRO-001`) | Legal + Clínica | La plataforma guarda colegio y número; no puede confirmar que la licencia esté activa ni registra el RNE |
| 7 | **Plazo de regularización de `SIN_DOCUMENTO`** (`GAP-ID-002`) | Legal + Clínica | La urgencia no se bloquea por identidad, pero un paciente indefinidamente sin identificar rompe la regla de no fusión silenciosa |
| 8 | **Vigencia de la denominación CPP/PTP** (`GAP-ID-003`) | Legal | El catálogo lleva `CPP` con `PTP` como alias y marcado para revisión |
| 9 | **Estatuto de telemedicina aplicable** (`GAP-TEL-001`) | Legal | Fuera de alcance de producto hasta decidirlo |
| 10 | **Alcance SUSALUD: núcleo HIS vs. reclamaciones** (`GAP-SUS-001`) | Legal | No afecta a admisión |

### 1.b El catálogo de medicamentos entero es colombiano

Merece renglón aparte porque no es una brecha de código sino de padrón:
`CatalogoCUMs` son **165.873 entradas del CUM colombiano** sincronizadas desde
`fevrips.sispro.gov.co`, con registro INVIMA. Es el mismo problema que un `+57`
en un teléfono, a escala de catálogo.

La comprobación de alergia **sí funciona sobre él**, porque el ATC es
internacional y no depende del padrón nacional. Lo que habrá que sustituir es el
listado de fármacos por el peruano (petitorio DIGEMID), no la barrera clínica.

---

## 2. Construible ya, ordenado por daño evitado

| # | Qué falta | Por qué importa | Coste |
|---|-----------|-----------------|-------|
| 1 | ~~**Recodificar las alergias en texto libre**~~ | Hecho. `allergy-coding.ts` propone grupos ATC y la pantalla ofrece recodificar con motivo obligatorio y revisión encadenada; lo que no es un fármaco se reclasifica en vez de forzarse. Lo que queda **no es ingeniería**: alguien tiene que revisar las alergias antiguas una por una, que es un trabajo clínico | — |
| 2 | **Posología estructurada en las recetas anteriores** | Las 95 prescripciones previas guardan «1 tableta», que no se puede sumar, y quedan marcadas `unverifiable` con su motivo. Recodificarlas es lo que haría comprobable el historial, no solo lo nuevo | Medio |
| 3 | ~~**Cobertura E2E de lo que sigue sin recorrido**~~ | Hecho. Veintiún recorridos y 296 comprobaciones, incluidos RIPS y el portal del paciente. Lo que queda es otra cosa: **cobertura por pantalla**, que hoy son 3 rutas de las 65 vistas — y sin ella un formulario puede estar roto sin que nada lo diga, como pasó con «Nueva atención». Ver [`auditoria-rutas-de-usuario.md`](auditoria-rutas-de-usuario.md) | Medio |
| 3b | **Anulación por error de registro** | Una cita creada con el paciente equivocado solo se puede *cancelar*, y eso deja una «cita cancelada» en la historia de alguien que nunca la tuvo: un contacto con el hospital que no ocurrió. Hace falta un estado propio, no un `delete` —R—07 lo prohíbe—. Se vuelve más probable ahora que existe el registro fuera de parrilla, que se teclea deprisa en mostrador | Bajo |
| 3c | **Unificar la aplicación de las barreras clínicas (D-OP-1)** | El agente de IA y el router llaman a las mismas funciones puras pero orquestan por separado. Hoy no hay riesgo. **Disparador, no fecha:** se unifica antes de añadir la siguiente barrera, porque añadirla antes la dejaría aplicada en una puerta y ausente en la otra | Bajo |
| 4 | **Los avisos que nadie envía** | `resolveTransport()` devuelve `null` y los trabajos `close-no-shows` y `dispatch-notifications` no están programados. La agenda promete avisar al paciente y no avisa nadie | Bajo el código, alta la decisión: falta proveedor y credenciales |

---

## 3. Deuda de seguridad conocida

Del registro de riesgos, lo que sigue en residual **medio o alto**:

- `R-SEC-011` **Alto** — portal del paciente sin endpoints de titular dedicados.
  La matriz le niega `clinical_records.*`, que es una negativa, no una solución.
- `R-SEC-001` / `R-SEC-010` **Medio** — `requirePatientAccess` no filtra por sede
  ni organización. Los encuentros sí (`enforceSiteAccess`).
- `R-SEC-002` / `R-SEC-012` **Medio** — los permisos de la base no se sincronizan
  desde `permissions.ts`, que es la fuente de verdad.
- `R-SEC-008` **Medio** si el proxy queda mal configurado en despliegue.

---

## Cómo se lee esto

Un elemento sale de la sección 1 cuando llega la fuente o la firma; sale de la 2
cuando está construido **y recorrido en la pantalla real**, no cuando compila.
Ese ha sido el criterio en todo lo anterior: los defectos que importaron
—alergia no comprobada, sexo mostrado al revés, cadena vacía anunciada como
íntegra— aparecieron ejecutando la aplicación con una cuenta real, no leyendo el
código.

## Referencias

- Auditoría y recorrido clínico: [`auditoria-mvp-clinico.md`](./auditoria-mvp-clinico.md)
- Las nueve reglas y su evidencia: [`invariantes-clinicas.md`](./invariantes-clinicas.md)
- Riesgos: [`risk-register.md`](./risk-register.md)
- Brechas normativas con su ficha completa: [`../regulatory/peru/legal-gaps.md`](../regulatory/peru/legal-gaps.md)
