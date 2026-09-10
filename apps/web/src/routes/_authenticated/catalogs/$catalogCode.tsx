import { Button } from "@ibt-his-platform/ui/components/button";
import { Input } from "@ibt-his-platform/ui/components/input";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

export const Route = createFileRoute("/_authenticated/catalogs/$catalogCode")({
  beforeLoad: routeAccessBeforeLoad("/catalogs"),
  component: CatalogEntriesPage,
});

const LIMIT = 100;

interface EntryRow {
  code: string;
  level: string;
  name: string;
  parentCode: string | null;
}

/**
 * El contenido de un padrón, en modo lectura.
 *
 * **No hay botón de sincronizar, ni de editar.** Un padrón al que se le pueden
 * añadir filas desde la aplicación deja de ser un padrón: lo que hay aquí es lo
 * que publicó la autoridad, y se cambia reemplazando el fichero versionado.
 */
function CatalogEntriesPage() {
  const { catalogCode } = Route.useParams();
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [querySearch, setQuerySearch] = useState("");

  useEffect(() => {
    document.title = `${catalogCode} | IBT HIS Platform`;
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, [catalogCode]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuerySearch(search);
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { data: catalogsData } = useQuery(
    orpc.peruReference.listCatalogs.queryOptions({ input: {} })
  );
  const catalog = catalogsData?.catalogs.find(
    (item) => item.code === catalogCode
  );

  const { data, isLoading } = useQuery(
    orpc.peruReference.listEntries.queryOptions({
      input: {
        catalogCode,
        limit: LIMIT,
        offset,
        search: querySearch || undefined,
      },
    })
  );

  const entries = (data?.entries ?? []) as EntryRow[];
  const total = data?.total ?? 0;

  return (
    <div className="space-y-4">
      <Link
        className="inline-flex items-center gap-1.5 text-muted-foreground text-xs hover:text-foreground"
        to="/catalogs"
      >
        <ArrowLeft size={13} />
        Padrones
      </Link>

      <PageHeader
        description={
          catalog
            ? `${catalog.authority}${catalog.legalBasis ? ` · ${catalog.legalBasis}` : ""} · ${total.toLocaleString("es-PE")} entradas`
            : catalogCode
        }
        title={catalog?.name ?? catalogCode}
      />

      {catalog?.sourceUrl ? (
        <p className="text-muted-foreground text-xs">
          Publicado en{" "}
          <a
            className="underline"
            href={catalog.sourceUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {catalog.sourceUrl}
          </a>
          {catalog.sourceChecksum ? (
            <>
              {" "}
              · sha256 del original{" "}
              <code>{catalog.sourceChecksum.slice(0, 16)}…</code>
            </>
          ) : null}
        </p>
      ) : null}

      <Input
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Buscar por código o nombre…"
        value={search}
      />

      <DataTable
        columns={[
          { header: "CÓDIGO", accessor: (row: EntryRow) => row.code },
          { header: "NOMBRE", accessor: (row: EntryRow) => row.name },
          { header: "NIVEL", accessor: (row: EntryRow) => row.level },
          {
            header: "DEPENDE DE",
            accessor: (row: EntryRow) => row.parentCode ?? "—",
          },
        ]}
        data={entries}
        emptyDescription="Ninguna entrada del padrón coincide con la búsqueda."
        emptyTitle="Sin resultados"
        isLoading={isLoading}
        keyExtractor={(row: EntryRow) => row.code}
      />

      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">
          {offset + 1}–{Math.min(offset + LIMIT, total)} de{" "}
          {total.toLocaleString("es-PE")}
        </span>
        <div className="flex gap-2">
          <Button
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - LIMIT))}
            size="sm"
            variant="outline"
          >
            Anterior
          </Button>
          <Button
            disabled={offset + LIMIT >= total}
            onClick={() => setOffset(offset + LIMIT)}
            size="sm"
            variant="outline"
          >
            Siguiente
          </Button>
        </div>
      </div>
    </div>
  );
}
