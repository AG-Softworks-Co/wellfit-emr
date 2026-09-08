/**
 * Las etiquetas viven en el dominio, no en la pantalla.
 *
 * Estaban aquí y por eso pudieron divergir del vocabulario que el servidor
 * admite: un fichero de la UI no tiene nada que le obligue a coincidir con una
 * lista de `packages/api`. Ahora se derivan del mismo módulo que define esa
 * lista, y una prueba lo comprueba — cosa que aquí no era posible, porque
 * `apps/web` no tiene corredor de pruebas.
 *
 * Este fichero se conserva como puerta: hay una docena de pantallas importando
 * desde `@/lib/clinical-labels`, y moverlas todas de golpe mezclaría un cambio
 * de rutas con un cambio de comportamiento.
 */

// biome-ignore lint/performance/noBarrelFile: es una puerta de compatibilidad de una linea, no un indice de modulos.
export * from "@ibt-his-platform/api/clinical/code-labels";
