import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { orpc } from "@/utils/orpc";

/**
 * Selector de profesional con busqueda.
 *
 * Compartido entre agenda, triaje, farmacia y alta: quien firma un acto
 * clinico se elige igual en toda la aplicacion.
 */
export function PractitionerSelect({
  value,
  onChange,
  id = "agenda-practitioner-select",
  clearable = true,
  placeholder = "Todos los profesionales",
}: {
  value: string;
  onChange: (practitionerId: string) => void;
  id?: string;
  clearable?: boolean;
  placeholder?: string;
}) {
  const [search, setSearch] = useState("");
  const { data, isLoading } = useQuery(
    orpc.facilities.listPractitioners.queryOptions({
      input: { limit: 25, offset: 0, search: search || undefined },
    })
  );

  return (
    <SearchSelect
      clearable={clearable}
      emptyMessage="No hay profesionales"
      id={id}
      loading={isLoading}
      onChange={onChange}
      onSearchChange={setSearch}
      options={(data?.practitioners ?? []).map((item) => ({
        value: item.id,
        label: item.fullName,
        description: `${item.documentType} ${item.documentNumber}`,
      }))}
      placeholder={placeholder}
      search={search}
      value={value}
    />
  );
}
