import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { orpc } from "@/utils/orpc";

/**
 * Selector de sede, compartido por agenda, referencias y cualquier vista que
 * necesite acotar por sede.
 *
 * Vivía dentro de `agenda/-components`: se promovió aquí cuando referencias lo
 * necesitó, en vez de duplicarlo o hacer que un módulo clínico dependa de la
 * agenda. Muestra nombre y código de sede — un `Select` crudo enseña el UUID
 * mientras el catálogo carga.
 */
export function SiteSelect({
  value,
  onChange,
  id = "site-select",
  className,
}: {
  className?: string;
  id?: string;
  onChange: (siteId: string) => void;
  value: string;
}) {
  const [search, setSearch] = useState("");
  const { data, isLoading } = useQuery(
    orpc.facilities.listSites.queryOptions({
      input: { limit: 25, offset: 0, search: search || undefined },
    })
  );

  return (
    <SearchSelect
      className={className}
      emptyMessage="No hay sedes disponibles"
      id={id}
      loading={isLoading}
      onChange={onChange}
      onSearchChange={setSearch}
      options={(data?.sites ?? []).map((site) => ({
        description: site.siteCode,
        label: site.name,
        value: site.id,
      }))}
      placeholder="Seleccionar sede..."
      search={search}
      value={value}
    />
  );
}
