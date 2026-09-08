import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { useQuery } from "@tanstack/react-query";
import { CalendarPlus, Loader2, Search } from "lucide-react";
import { useState } from "react";
import { PractitionerSelect } from "@/components/practitioner-select";
import { orpc } from "@/utils/orpc";

import {
  addDays,
  formatDateShort,
  formatTime,
  ServiceUnitSelect,
} from "./agenda-shared";

/**
 * «Necesito una cita de cardiología, ¿cuándo hay?».
 *
 * La agenda del día contesta qué pasa hoy, y la rejilla contesta quién tiene
 * hueco hoy. Ninguna de las dos contesta la pregunta que llega por teléfono,
 * que no trae fecha: se busca por especialidad y duración, y la fecha es el
 * resultado, no el punto de partida.
 *
 * Se busca en un rango de días y no en uno solo porque decir «hoy no hay» sin
 * ofrecer el próximo hueco obliga a repetir la búsqueda día por día.
 */

/** Cuántos días se miran hacia adelante desde la fecha elegida. */
const HORIZON_OPTIONS = [
  { days: 1, label: "Ese día" },
  { days: 7, label: "Esa semana" },
  { days: 30, label: "Ese mes" },
];

const DURATION_OPTIONS = [15, 20, 30, 45, 60];

interface FoundSlot {
  durationMinutes: number;
  endAt: Date;
  id: string;
  practitionerId: string | null;
  practitionerName: string | null;
  serviceUnitName: string | null;
  specialtyName: string | null;
  startAt: Date;
}

export function AvailabilitySearchDialog({
  onOpenChange,
  onPick,
  open,
  siteId,
  siteName,
  startDate,
}: {
  onOpenChange: (open: boolean) => void;
  /** Llevar el cupo elegido al alta, que es quien sabe reservarlo. */
  onPick: (slot: FoundSlot) => void;
  open: boolean;
  siteId: string;
  siteName: string;
  startDate: string;
}) {
  const [date, setDate] = useState(startDate);
  const [horizon, setHorizon] = useState(7);
  const [specialtyCode, setSpecialtyCode] = useState("");
  const [practitionerId, setPractitionerId] = useState("");
  const [serviceUnitId, setServiceUnitId] = useState("");
  const [duration, setDuration] = useState(30);
  const [submitted, setSubmitted] = useState(false);

  const { data: specialties } = useQuery(
    orpc.scheduling.listSpecialties.queryOptions({ input: {} })
  );

  const fromDate = new Date(`${date}T00:00:00`);
  const toDate = addDays(fromDate, horizon);

  const { data, isFetching } = useQuery({
    ...orpc.scheduling.searchAvailability.queryOptions({
      input: {
        fromDate,
        limit: 60,
        practitionerId: practitionerId || undefined,
        serviceUnitId: serviceUnitId || undefined,
        siteId,
        specialtyCode: specialtyCode || undefined,
        toDate,
      },
    }),
    enabled: open && Boolean(siteId) && submitted,
    retry: false,
  });

  /*
    La duración pedida se aplica aquí y no en el servidor: la parrilla publica
    cupos de un tamaño fijo, así que pedir cuarenta y cinco minutos significa
    quedarse con los cupos que ya duran eso o más. Filtrarlo en el servidor
    obligaría a inventar cupos que la parrilla no tiene.
  */
  const results = ((data?.slots ?? []) as FoundSlot[]).filter(
    (slot) => slot.durationMinutes >= duration
  );

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-3xl">
        <DialogTitle className="flex items-center gap-2">
          <Search size={16} />
          Buscar disponibilidad
        </DialogTitle>
        <DialogDescription>
          Encuentre el próximo hueco de una especialidad en {siteName}.
        </DialogDescription>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="search-date">Desde</Label>
            <Input
              id="search-date"
              onChange={(event) => setDate(event.target.value)}
              type="date"
              value={date}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="search-horizon">Buscar en</Label>
            <Select
              onValueChange={(value) => setHorizon(Number(value))}
              value={String(horizon)}
            >
              <SelectTrigger id="search-horizon">
                <SelectValue>
                  {(value) =>
                    HORIZON_OPTIONS.find(
                      (option) => String(option.days) === value
                    )?.label ?? ""
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {HORIZON_OPTIONS.map((option) => (
                  <SelectItem key={option.days} value={String(option.days)}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="search-duration">Duración mínima</Label>
            <Select
              onValueChange={(value) => setDuration(Number(value))}
              value={String(duration)}
            >
              <SelectTrigger id="search-duration">
                <SelectValue>{(value) => `${value} minutos`}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {DURATION_OPTIONS.map((option) => (
                  <SelectItem key={option} value={String(option)}>
                    {option} minutos
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="search-specialty">Especialidad</Label>
            <Select
              onValueChange={(value) => setSpecialtyCode(String(value))}
              value={specialtyCode}
            >
              <SelectTrigger id="search-specialty">
                <SelectValue placeholder="Todas">
                  {(value) =>
                    (specialties ?? []).find((item) => item.code === value)
                      ?.name ?? "Todas"
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(specialties ?? []).map((item) => (
                  <SelectItem key={item.code} value={item.code}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="search-practitioner">Profesional</Label>
            <PractitionerSelect
              id="search-practitioner"
              onChange={setPractitionerId}
              value={practitionerId}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="search-room">Consultorio</Label>
            <ServiceUnitSelect
              onChange={setServiceUnitId}
              siteId={siteId}
              value={serviceUnitId}
            />
          </div>
        </div>

        <Button
          className="w-full"
          disabled={isFetching}
          onClick={() => setSubmitted(true)}
          type="button"
        >
          {isFetching ? (
            <Loader2 className="mr-1.5 animate-spin" size={14} />
          ) : (
            <Search className="mr-1.5" size={14} />
          )}
          Buscar disponibilidad
        </Button>

        {submitted && !isFetching && (
          <div className="max-h-[40vh] overflow-y-auto rounded-sm border">
            {results.length === 0 ? (
              <p className="p-8 text-center text-muted-foreground text-sm">
                No hay huecos con esos criterios en el periodo elegido. Amplíe
                el periodo, quite un filtro o revise la parrilla publicada.
              </p>
            ) : (
              <ul className="divide-y">
                {results.map((slot) => (
                  <li
                    className="flex items-center gap-3 px-3 py-2"
                    key={slot.id}
                  >
                    <span className="w-40 shrink-0">
                      <span className="block font-medium text-sm tabular-nums">
                        {formatTime(slot.startAt)} – {formatTime(slot.endAt)}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {formatDateShort(slot.startAt)} · {slot.durationMinutes}{" "}
                        min
                      </span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">
                        {slot.practitionerName ?? "Sin profesional asignado"}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {[slot.specialtyName, slot.serviceUnitName]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <Button
                      onClick={() => onPick(slot)}
                      size="sm"
                      type="button"
                    >
                      <CalendarPlus className="mr-1" size={13} />
                      Agendar
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {submitted && results.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            {results.length} hueco(s) entre el {formatDateShort(fromDate)} y el{" "}
            {formatDateShort(toDate)}.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

export type { FoundSlot };
