/**
 * Cola unica de escrituras largas.
 *
 * SQLite admite un solo escritor. Mientras una escritura fuera una sola
 * sentencia, dos peticiones simultaneas se estorbaban durante microsegundos y
 * el reintento bastaba. Con transacciones —la fila y su revision entran juntas
 * o no entran (R—07)— la ventana se alarga lo suficiente para que una escritura
 * de auditoria disparada y olvidada choque contra ella con SQLITE_BUSY.
 *
 * Existian dos colas separadas, una para la auditoria y otra para el historial,
 * y por eso seguian chocando entre si: serializar cada una por su lado no evita
 * que la primera escriba mientras la segunda tiene la transaccion abierta. Este
 * modulo es la unica cola, y todo lo que abra transaccion o escriba en cadena
 * pasa por aqui.
 *
 * No es un cerrojo de negocio: no protege invariantes, solo evita que dos
 * escrituras validas se pisen. Las invariantes viven en las transacciones.
 */

let queue: Promise<unknown> = Promise.resolve();

export function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
  // Se encadena tanto en exito como en fallo: si una escritura falla, la
  // siguiente debe correr igual en vez de quedarse esperando para siempre.
  const next = queue.then(task, task);
  queue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}
