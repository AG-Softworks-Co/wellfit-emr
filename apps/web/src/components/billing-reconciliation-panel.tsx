import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Copy, FileWarning } from "lucide-react";

import { orpc } from "@/utils/orpc";

/**
 * Conciliación entre lo registrado y lo facturado (R—06).
 *
 * Responde las dos preguntas que el modelo dejaba sin respuesta: qué se
 * registró y nadie cobró —dinero que la institución pierde sin enterarse— y qué
 * se cobró sin respaldo en la historia.
 *
 * Las líneas sin acto declarado se listan aparte y en tono neutro: hay cobros
 * legítimos sin acto clínico, como una estancia o un insumo. Marcarlas como
 * error enseñaría a ignorar el panel entero.
 */
export function BillingReconciliationPanel({
  encounterId,
}: {
  encounterId: string;
}) {
  const { data, error, isLoading } = useQuery(
    orpc.billingItems.reconcile.queryOptions({ input: { encounterId } })
  );

  if (isLoading) {
    return (
      <p className="text-muted-foreground text-sm">Conciliando facturación…</p>
    );
  }

  if (error) {
    return (
      <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
        <p className="font-medium">No se pudo conciliar la facturación.</p>
        <p className="mt-1 text-xs">
          Puede que su cuenta no tenga permiso de facturación. Un vacío aquí no
          significaría que todo cuadra.
        </p>
      </div>
    );
  }

  if (!data) {
    return null;
  }

  if (data.isClean) {
    return (
      <div className="flex items-start gap-2 rounded-sm border border-emerald-300 bg-emerald-50/80 px-3 py-2 text-emerald-950 text-xs dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
        <CheckCircle2 className="mt-0.5 shrink-0" size={14} />
        <div>
          <p className="font-medium">Facturación conciliada</p>
          <p className="mt-0.5">{data.summary}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-sm border p-3">
      <div className="flex items-start gap-2">
        <AlertTriangle
          className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
          size={14}
        />
        <div>
          <p className="font-medium text-sm">Conciliación pendiente</p>
          <p className="mt-0.5 text-muted-foreground text-xs">{data.summary}</p>
        </div>
      </div>

      {data.unbilledActs.length > 0 ? (
        <section>
          <h4 className="mt-2 font-medium text-xs">Registrado sin facturar</h4>
          <ul className="mt-1 space-y-1">
            {data.unbilledActs.map((act) => (
              <li className="text-muted-foreground text-xs" key={act.id}>
                • {act.message}{" "}
                <span className="text-foreground">{act.description}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.duplicates.length > 0 ? (
        <section>
          <h4 className="mt-2 flex items-center gap-1.5 font-medium text-xs">
            <Copy size={11} />
            Facturado más de una vez
          </h4>
          <ul className="mt-1 space-y-1">
            {data.duplicates.map((entry) => (
              <li className="text-muted-foreground text-xs" key={entry.actId}>
                • {entry.message}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.unbackedItems.length > 0 ? (
        <section>
          <h4 className="mt-2 flex items-center gap-1.5 font-medium text-xs">
            <FileWarning size={11} />
            Sin acto clínico declarado
          </h4>
          <ul className="mt-1 space-y-1">
            {data.unbackedItems.map((item) => (
              <li className="text-muted-foreground text-xs" key={item.itemId}>
                • {item.message}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-muted-foreground text-xs">
            No siempre es un error: una estancia o un insumo pueden no tener
            acto clínico de origen.
          </p>
        </section>
      ) : null}
    </div>
  );
}
