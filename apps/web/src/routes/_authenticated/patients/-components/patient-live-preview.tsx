import { cn } from "@ibt-his-platform/ui/lib/utils";
import { CheckCircle2 } from "lucide-react";

import {
  ageFrom,
  fullNameOf,
  initialsOf,
  type PatientFormValues,
  PREFERRED_CHANNELS,
  parseBirthDate,
} from "./patient-form-model";

/** Lo que aún no se ha diligenciado se dice, no se deja en blanco. */
const NOT_SET = "Sin registrar";

function PreviewBlock({
  action,
  children,
  title,
}: {
  action?: React.ReactNode;
  children: React.ReactNode;
  title: string;
}) {
  return (
    <section className="border-b px-4 py-3 last:border-b-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-[11px] text-muted-foreground uppercase tracking-wide">
          {title}
        </h3>
        {action}
      </div>
      <div className="mt-1.5 space-y-0.5 text-[13px]">{children}</div>
    </section>
  );
}

function Line({
  muted,
  value,
}: {
  muted?: boolean;
  value: string | null | undefined;
}) {
  return (
    <p className={cn("truncate", (muted || !value) && "text-muted-foreground")}>
      {value || NOT_SET}
    </p>
  );
}

/**
 * Vista previa de la ficha: refleja en vivo lo que el usuario escribe, sin
 * guardar nada. No muestra checklist ni porcentaje de completitud — solo los
 * datos tal como quedarán en la ficha.
 */
export function PatientLivePreview({
  documentTypeLabel,
  genderLabel,
  municipalityLabel,
  onAddInsurance,
  payerLabel,
  sexLabel,
  values,
}: {
  documentTypeLabel: string;
  genderLabel: string;
  municipalityLabel: string;
  onAddInsurance: () => void;
  payerLabel: string | null;
  sexLabel: string;
  values: PatientFormValues;
}) {
  const fullName = fullNameOf(values);
  const birthDate = parseBirthDate(values.birthDate);
  const hasDocument = Boolean(
    values.primaryDocumentType && values.primaryDocumentNumber.trim()
  );
  const channel = PREFERRED_CHANNELS.find(
    (item) => item.value === values.preferredChannel
  );

  return (
    <aside
      aria-label="Vista previa de la ficha"
      className="overflow-hidden rounded-xl border bg-card shadow-sm"
    >
      <header className="border-b px-4 py-3">
        <h2 className="font-semibold text-[15px]">Vista previa de la ficha</h2>
        <span className="mt-1.5 inline-flex rounded-full bg-primary/10 px-2 py-0.5 font-medium text-[11px] text-primary">
          Nuevo paciente
        </span>
      </header>

      <div className="flex items-center gap-3 border-b px-4 py-3">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary text-sm"
        >
          {initialsOf(values.firstName, values.lastName1)}
        </span>
        <p className="min-w-0 flex-1 truncate font-semibold text-[15px]">
          {fullName || "Nombre del paciente"}
        </p>
      </div>

      <PreviewBlock title="Identificación">
        <p className="flex items-center gap-1.5">
          {hasDocument ? (
            <>
              <span className="truncate">
                {documentTypeLabel} {values.primaryDocumentNumber}
              </span>
              <CheckCircle2
                aria-label="Documento verificado"
                className="shrink-0 text-emerald-600"
                size={13}
              />
            </>
          ) : (
            <span className="text-muted-foreground">{NOT_SET}</span>
          )}
        </p>
      </PreviewBlock>

      <PreviewBlock title="Datos personales">
        <Line
          value={
            birthDate
              ? `${birthDate.toLocaleDateString("es-CO", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })} · ${ageFrom(birthDate)} años`
              : null
          }
        />
        <Line
          value={[sexLabel, genderLabel].filter(Boolean).join(" · ") || null}
        />
      </PreviewBlock>

      <PreviewBlock title="Contacto">
        <Line
          value={
            values.phone
              ? `${values.phoneCountry} ${values.phone}${channel ? ` · ${channel.label}` : ""}`
              : null
          }
        />
        <Line value={values.email || null} />
      </PreviewBlock>

      <PreviewBlock title="Residencia">
        <Line
          value={
            [values.address, values.neighborhood].filter(Boolean).join(" · ") ||
            null
          }
        />
        <Line value={municipalityLabel || null} />
      </PreviewBlock>

      <PreviewBlock
        action={
          <button
            className="rounded-sm px-1 font-medium text-primary text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={onAddInsurance}
            type="button"
          >
            Agregar
          </button>
        }
        title="Aseguramiento"
      >
        <Line value={payerLabel} />
      </PreviewBlock>

      <p className="px-4 py-3 text-[11px] text-muted-foreground">
        Esta información se actualizará mientras completas el formulario.
      </p>
    </aside>
  );
}
