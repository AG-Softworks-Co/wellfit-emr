import { useQuery } from "@tanstack/react-query";
import { SearchSelect } from "@wellfit-emr/ui/components/search-select";
import { useEffect, useState } from "react";
import { orpc } from "@/utils/orpc";

/** Busca en el catálogo EAPB de SISPRO y devuelve código + razón social. */
export function EapbPicker({
  onPick,
}: {
  onPick: (code: string, name: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const { data, isLoading } = useQuery({
    ...orpc.payers.searchEapb.queryOptions({
      input: { limit: 20, search: query.length >= 2 ? query : "  " },
    }),
    enabled: query.length >= 2,
  });
  const items = data?.items ?? [];
  return (
    <SearchSelect
      emptyMessage="Escriba al menos 2 letras para buscar en SISPRO"
      loading={isLoading}
      onChange={(value) => {
        const found = items.find((item) => item.code === value);
        if (found) {
          onPick(found.code, found.name);
          setSearch(`${found.code} — ${found.name}`);
        }
      }}
      onSearchChange={setSearch}
      options={items.map((item) => ({
        description: item.nit ? `NIT ${item.nit}` : item.name,
        label: `${item.code} — ${item.name}`,
        value: item.code,
      }))}
      placeholder="Buscar EAPB por código o razón social..."
      search={search}
      value=""
    />
  );
}
