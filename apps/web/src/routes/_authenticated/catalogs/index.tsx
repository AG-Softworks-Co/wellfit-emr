import { Skeleton } from "@ibt-his-platform/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { FileCheck2, Table } from "lucide-react";
import { useEffect } from "react";
import { PageHeader } from "@/components/page-header";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

export const Route = createFileRoute("/_authenticated/catalogs/")({
  beforeLoad: routeAccessBeforeLoad("/catalogs"),
  component: CatalogsPage,
});

/**
 * Los padrones oficiales, y de quién es cada uno.
 *
 * Antes esta pantalla listaba 34 tablas de SISPRO con un botón de
 * «Sincronizar». Ya no hay nada que sincronizar: los padrones se cargan de un
 * fichero versionado, con `bun run sync-peru-catalogs`. **Que no haya botón es
 * la mitad del punto**: un endpoint que dispara una descarga desde un portal
 * del Estado convierte la disponibilidad de ese portal en disponibilidad del
 * hospital, y mientras se escribía esto el de SUSALUD no respondía.
 *
 * Lo que sí enseña, y antes no, es **quién firma cada padrón**: la autoridad y
 * la norma. Quien elige un código merece saber si lo respalda una resolución
 * ministerial o es un puente declarado.
 */
function CatalogsPage() {
  useEffect(() => {
    document.title = "Padrones oficiales | IBT HIS Platform";
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, []);

  const { data, isLoading } = useQuery(
    orpc.peruReference.listCatalogs.queryOptions({ input: {} })
  );

  const catalogs = data?.catalogs ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        description="Los padrones que rigen lo que se puede escribir: INEI para la geografía, MINSA para diagnósticos y procedimientos"
        icon={Table}
        iconBgClass="bg-sky-50 text-sky-600"
        title="Padrones oficiales"
      />

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2">
        {catalogs.map((catalog) => (
          <Link
            className="block rounded-sm border p-4 transition-colors hover:border-foreground/30"
            key={catalog.code}
            params={{ catalogCode: catalog.code }}
            to="/catalogs/$catalogCode"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold text-sm">{catalog.name}</h3>
                <p className="mt-0.5 text-muted-foreground text-xs">
                  {catalog.authority}
                  {catalog.legalBasis ? ` · ${catalog.legalBasis}` : ""}
                </p>
              </div>
              <span className="whitespace-nowrap text-muted-foreground text-xs">
                {catalog.entryCount.toLocaleString("es-PE")} entradas
              </span>
            </div>

            {catalog.description ? (
              <p className="mt-2 text-muted-foreground text-xs leading-relaxed">
                {catalog.description}
              </p>
            ) : null}

            {/* Un puente que se presenta como padrón es peor que un hueco. */}
            {catalog.status === "provisional" ? (
              <p className="mt-2 rounded-sm border border-amber-300 bg-amber-50/80 px-2 py-1.5 text-amber-950 text-xs dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                <span className="font-medium">Provisional. </span>
                {catalog.statusReason}
              </p>
            ) : (
              <p className="mt-2 flex items-center gap-1.5 text-emerald-700 text-xs dark:text-emerald-400">
                <FileCheck2 size={13} />
                Oficial, verificable contra el fichero publicado por la
                autoridad
              </p>
            )}
          </Link>
        ))}
      </div>

      {!isLoading && catalogs.length === 0 ? (
        <div className="rounded-sm border border-dashed p-6 text-center">
          <p className="font-medium text-sm">No hay padrones cargados</p>
          <p className="mt-1 text-muted-foreground text-xs">
            Ejecute <code>bun run sync-peru-catalogs</code>. Sin ellos no se
            puede codificar un diagnóstico ni resolver un distrito.
          </p>
        </div>
      ) : null}
    </div>
  );
}
