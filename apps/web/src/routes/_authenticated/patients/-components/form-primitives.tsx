import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { ChevronDown, Info } from "lucide-react";
import { useId, useState } from "react";

/**
 * Campo con etiqueta siempre visible, marca de obligatorio y error asociado
 * por `aria-describedby`. El `placeholder` nunca sustituye a la etiqueta.
 */
export function Field({
  children,
  className,
  error,
  hint,
  htmlFor,
  label,
  required,
}: {
  children: React.ReactNode;
  className?: string;
  error?: string;
  hint?: string;
  htmlFor: string;
  label: string;
  required?: boolean;
}) {
  return (
    <div className={cn("space-y-1", className)}>
      <Label className="flex items-center gap-1" htmlFor={htmlFor}>
        {label}
        {required && (
          <span aria-hidden="true" className="text-red-600">
            *
          </span>
        )}
        {required && <span className="sr-only">(obligatorio)</span>}
        {hint && (
          <span
            aria-label={hint}
            className="text-muted-foreground/70"
            role="note"
            title={hint}
          >
            <Info aria-hidden="true" size={12} />
          </span>
        )}
      </Label>
      {children}
      {error && (
        <p
          className="text-red-600 text-xs"
          id={`${htmlFor}-error`}
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
}

/** `Input` cableado a `Field`: aplica `aria-invalid` y `aria-describedby`. */
export function TextField({
  className,
  error,
  hint,
  id,
  inputMode,
  label,
  maxLength,
  onBlur,
  onChange,
  placeholder,
  required,
  type = "text",
  value,
}: {
  className?: string;
  error?: string;
  hint?: string;
  id: string;
  inputMode?: "text" | "numeric" | "tel" | "email";
  label: string;
  maxLength?: number;
  onBlur?: () => void;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  type?: string;
  value: string;
}) {
  return (
    <Field
      className={className}
      error={error}
      hint={hint}
      htmlFor={id}
      label={label}
      required={required}
    >
      <Input
        aria-describedby={error ? `${id}-error` : undefined}
        aria-invalid={Boolean(error)}
        id={id}
        inputMode={inputMode}
        maxLength={maxLength}
        onBlur={onBlur}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        type={type}
        value={value}
      />
    </Field>
  );
}

export interface SelectOption {
  label: string;
  value: string;
}

/**
 * Selector nativo: accesible por teclado sin trabajo extra y suficiente para
 * catálogos cortos. Los catálogos largos usan `SearchSelect`.
 */
export function SelectField({
  className,
  disabled,
  error,
  hint,
  id,
  label,
  onChange,
  options,
  placeholder = "Seleccionar...",
  required,
  value,
}: {
  className?: string;
  disabled?: boolean;
  error?: string;
  hint?: string;
  id: string;
  label: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  required?: boolean;
  value: string;
}) {
  return (
    <Field
      className={className}
      error={error}
      hint={hint}
      htmlFor={id}
      label={label}
      required={required}
    >
      <select
        aria-describedby={error ? `${id}-error` : undefined}
        aria-invalid={Boolean(error)}
        className={cn(
          "h-9 w-full rounded-md border bg-background px-2.5 text-sm transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          "disabled:cursor-not-allowed disabled:opacity-50",
          error && "border-red-500"
        )}
        disabled={disabled}
        id={id}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Sección numerada del formulario, como en el diseño de referencia. */
export function FormSection({
  children,
  index,
  title,
}: {
  children: React.ReactNode;
  index: number;
  title: string;
}) {
  return (
    <section aria-label={title} className="border-b px-5 py-4 last:border-b-0">
      <h2 className="mb-3 font-semibold text-[15px] text-primary">
        {index}. {title}
      </h2>
      {children}
    </section>
  );
}

/** Acordeón compacto para los bloques secundarios del formulario. */
export function FormAccordion({
  badge,
  children,
  description,
  icon: Icon,
  title,
}: {
  badge?: React.ReactNode;
  children: React.ReactNode;
  description: string;
  icon: typeof Info;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return (
    <div className="min-w-0 flex-1 rounded-lg border bg-card">
      <button
        aria-controls={panelId}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <Icon aria-hidden="true" className="shrink-0 text-primary" size={17} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate font-medium text-sm">{title}</span>
            {badge}
          </span>
          <span className="block truncate text-[11px] text-muted-foreground">
            {description}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180"
          )}
          size={16}
        />
      </button>
      {open && (
        <div className="border-t p-3" id={panelId}>
          {children}
        </div>
      )}
    </div>
  );
}

/** Etiqueta de estado pequeña, reutilizada en acordeones y vista previa. */
export function StatusPill({
  children,
  tone = "muted",
}: {
  children: React.ReactNode;
  tone?: "muted" | "pending" | "ok";
}) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2 py-0.5 font-medium text-[10px]",
        tone === "pending" &&
          "bg-amber-500/15 text-amber-700 dark:text-amber-400",
        tone === "ok" &&
          "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
        tone === "muted" && "bg-muted text-muted-foreground"
      )}
    >
      {children}
    </span>
  );
}
