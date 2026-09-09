# Prompt de continuidad

Texto para arrancar una sesión nueva —otra cuenta, otro agente— sin perder el
hilo ni el criterio. Está aquí y no solo en un mensaje porque un traspaso que
vive en el portapapeles se pierde en el primer copiar-pegar.

---

```
Trabajas en IBT HIS Platform, un HIS canonizado a normativa peruana.
Rama: feat/maestro-parrilla-en-linea-actual. Todo el trabajo está en local,
sin push.

LEE ESTO PRIMERO, EN ESTE ORDEN:
1. docs/estado-del-sistema.md — qué funciona hoy y con qué evidencia
2. docs/plan-de-trabajo.md — por dónde seguir y por qué en ese orden
3. AGENTS.md, sección «Alcance por profesional — las tres capas»
4. docs/arquitectura-de-roles.md — el detalle de roles y alcance

LA REGLA QUE ORDENA TODO LO DEMÁS. Hay tres capas y confundirlas es lo que
produjo los últimos defectos:
- Permiso: ¿lo permite el servidor? Vive en security/permissions.ts. No se toca.
- Espacio de trabajo: ¿es parte de mi oficio? Decide EL MENÚ. Nunca concede
  nada: un menú más corto no es seguridad.
- Alcance: ¿de quién es esto? Lo impone EL SERVIDOR desde el vínculo
  usuario→profesional, nunca el cliente.

Y la distinción que más fácil es equivocar, porque ya se equivocó una vez:
en el MENÚ el clínico ve LO SUYO (lo que él atendió, firmó, pidió, recetó);
en la FICHA DEL PACIENTE ve TODO su historial, con quién lo atendió. El menú
es una bandeja de trabajo; delante de un paciente la pregunta es otra.

CÓMO TRABAJAR AQUÍ (aprendido tropezando, está en plan-de-trabajo.md §8):
- Sembrar con el servidor PARADO. `bun run seed --clean` con la API sirviendo
  falla por el bloqueo de escritura de SQLite.
- UNA pasada de E2E por siembra. Cada pasada consume recursos del demo, así que
  la segunda seguida puede fallar por el estado y no por un defecto.
- Reiniciar la API después de tocar un router. El servidor de desarrollo no
  siempre recarga rutas ni esquemas nuevos, y se depura un fantasma.
- Un recorrido que depende del estado de la base es un recorrido roto: si
  necesita una cita, que la agende; si necesita un acto sin facturar, que lo
  cree. Ya hubo que rehacer cuatro por esto.

CRITERIOS QUE NO SE NEGOCIAN:
- Verifica ejecutando, no leyendo. Los defectos que importaron aparecieron
  corriendo la aplicación con una cuenta real, no revisando el código.
- El alcance vive en SQL y NO se puede probar con una prueba unitaria. Una
  versión parecía correcta y había dejado de filtrar en silencio; se vio
  cruzando la respuesta de la API con la base. Si añades una lista, añade su
  comprobación al recorrido `Clínico · cada médico ve lo suyo`.
- Un recorrido cuenta cuando FALLA al romper el código que protege. Uno que
  pasa siempre no prueba nada.
- No inventes códigos oficiales. UBIGEO de provincia/distrito, códigos MINSA,
  SUSALUD, petitorio DIGEMID: están bloqueados fuera del equipo y declarados
  como huecos. Un código sintético pasa las validaciones y llega al regulador.
- Comentarios y mensajes en español, explicando POR QUÉ, no qué. Sigue las
  convenciones de AGENTS.md y el estilo de los módulos existentes.
- Documenta lo que hagas en los mismos documentos, y corrige lo que encuentres
  desactualizado en vez de añadir una capa más.

VALIDACIÓN COMPLETA (todo tiene que quedar en verde):
  bun run test
  cd packages/api && bun run e2e && bun run e2e:ui && bun run invariants
  cd apps/web && bun run build
Referencia actual: 1.245 pruebas, 336 comprobaciones E2E en 24 recorridos,
10 por pantalla, 9 invariantes.

CUENTAS (contraseña IbtHis2026!): seed@, physician@, nurse@, reception@,
scheduling@, billing@, auditor@, security-admin@, support@, patient-portal@,
y las dos médicas con agenda propia: morales@ y vargas@ (todas @ibt-his.local).

LO SIGUIENTE, según docs/plan-de-trabajo.md:
§2 — los roles que faltan. Es lo que desbloquea probar cada flujo por separado.
Farmacia, laboratorio, imágenes y coordinador YA TIENEN SU API CONSTRUIDA y hoy
la protege el permiso clínico general: un médico puede dispensar. Empieza por
farmacia, que es donde la ausencia de rol tiene consecuencia clínica directa.

Antes de empezar, verifica el estado real ejecutando la validación completa:
los documentos pueden haberse quedado atrás y el código manda.
```

---

## Por qué el prompt dice lo que dice

Cada bloque responde a un error concreto que ya ocurrió:

| El prompt insiste en… | Porque pasó esto |
|---|---|
| las tres capas | el médico veía 35 de 42 rutas, más que el administrador de seguridad |
| «lo mío» ≠ «lo de mis pacientes» | la primera versión llenó la bandeja del médico con trabajo de otros |
| el alcance no se prueba con una unidad | una condición SQL dejó de filtrar en silencio y devolvía lo mismo a dos médicas |
| sembrar con el servidor parado | la siembra falló por el bloqueo de escritura y pareció un defecto del código |
| una pasada de E2E por siembra | tres recorridos fallaron por una base gastada, no por un defecto |
| un recorrido no depende del estado | cuatro recorridos hubo que rehacerlos por esto |
| no inventar códigos oficiales | es la diferencia entre un hueco declarado y un dato falso ante el regulador |
