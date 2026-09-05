"use client";

import { cn } from "@ibt-his-platform/ui/lib/utils";
import { ChevronDown, Search, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "./button";
import { Input } from "./input";
import { Skeleton } from "./skeleton";

interface AnchorRect {
  left: number;
  top: number;
  width: number;
}

export interface SearchSelectOption {
  description?: string;
  label: string;
  value: string;
}

interface SearchSelectProps {
  className?: string;
  clearable?: boolean;
  disabled?: boolean;
  emptyMessage?: string;
  id?: string;
  loading?: boolean;
  name?: string;
  onBlur?: () => void;
  onChange: (value: string) => void;
  onSearchChange: (search: string) => void;
  options: SearchSelectOption[];
  placeholder?: string;
  required?: boolean;
  search: string;
  value: string;
}

export function SearchSelect({
  value,
  onChange,
  search,
  onSearchChange,
  options,
  loading = false,
  placeholder = "Buscar...",
  emptyMessage = "No hay resultados",
  disabled = false,
  clearable = true,
  className,
  id,
  name,
  onBlur,
  required = false,
}: SearchSelectProps) {
  const [open, setOpen] = useState(false);
  /** Mientras se escribe, el input muestra el texto de búsqueda, no la selección. */
  const [editing, setEditing] = useState(false);
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  /**
   * Dos opciones con el mismo valor no son dos opciones.
   *
   * Los catalogos clinicos traen la misma entrada repetida (un medicamento con
   * dos presentaciones que comparten codigo, por ejemplo). Pintadas las dos, el
   * usuario elige entre alternativas que al guardarse son identicas, y React
   * ademas pierde la identidad de la fila porque la clave se repite. Se queda la
   * primera; el duplicado no aportaba nada que el usuario pudiera distinguir.
   */
  const uniqueOptions = options.filter(
    (opt, index) => options.findIndex((o) => o.value === opt.value) === index
  );

  const selectedOption = uniqueOptions.find((o) => o.value === value);
  const displayValue =
    !editing && selectedOption ? selectedOption.label : search;

  /** El popup vive en un portal: un `Card` con `overflow-hidden` lo recortaría. */
  const syncAnchor = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) {
      setAnchor({ left: rect.left, top: rect.bottom, width: rect.width });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    syncAnchor();
    window.addEventListener("scroll", syncAnchor, true);
    window.addEventListener("resize", syncAnchor);
    return () => {
      window.removeEventListener("scroll", syncAnchor, true);
      window.removeEventListener("resize", syncAnchor);
    };
  }, [open, syncAnchor]);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      const target = e.target as Node;
      if (
        !(
          containerRef.current?.contains(target) ||
          listboxRef.current?.contains(target)
        )
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  /**
   * Al enfocar con una opción ya elegida se limpia la búsqueda para volver a
   * listar todo el catálogo; de lo contrario solo se vería la propia selección.
   */
  function handleFocus() {
    setOpen(true);
    if (value) {
      setEditing(true);
      onSearchChange("");
    }
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    setEditing(true);
    if (value) {
      onChange("");
    }
    onSearchChange(e.target.value);
    setOpen(true);
  }

  function handleSelect(option: SearchSelectOption) {
    onChange(option.value);
    onSearchChange(option.label);
    setEditing(false);
    setOpen(false);
    inputRef.current?.blur();
  }

  function handleClear() {
    onChange("");
    onSearchChange("");
    setEditing(false);
    setOpen(false);
  }

  return (
    <div className={cn("relative", className)} ref={containerRef}>
      <div className="relative">
        <Input
          aria-activedescendant={
            selectedOption ? `${id}-option-${selectedOption.value}` : undefined
          }
          aria-autocomplete="list"
          aria-controls={open ? `${id}-listbox` : undefined}
          aria-expanded={open}
          className="pr-16"
          disabled={disabled}
          id={id}
          name={name}
          onBlur={() => {
            setTimeout(() => {
              if (!containerRef.current?.contains(document.activeElement)) {
                setOpen(false);
                // Sin selección nueva, el input vuelve a mostrar la etiqueta actual.
                setEditing(false);
                onBlur?.();
              }
            }, 120);
          }}
          onChange={handleInputChange}
          onFocus={handleFocus}
          placeholder={placeholder}
          ref={inputRef}
          required={required}
          value={displayValue}
        />
        <div className="absolute top-0 right-0 flex h-8 items-center">
          {clearable && value && (
            <Button
              onClick={handleClear}
              size="icon-xs"
              tabIndex={-1}
              type="button"
              variant="ghost"
            >
              <X size={12} />
            </Button>
          )}
          <Button
            disabled={disabled}
            onClick={() => {
              if (open) {
                setOpen(false);
                setEditing(false);
                return;
              }
              inputRef.current?.focus();
              handleFocus();
            }}
            size="icon-xs"
            tabIndex={-1}
            type="button"
            variant="ghost"
          >
            <ChevronDown size={12} />
          </Button>
        </div>
      </div>

      {open &&
        anchor &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed z-[60] rounded-sm border border-input bg-popover shadow-lg"
            id={`${id}-listbox`}
            ref={listboxRef}
            role="listbox"
            style={{
              left: anchor.left,
              top: anchor.top + 4,
              width: anchor.width,
            }}
          >
            {(() => {
              if (loading) {
                return (
                  <div className="space-y-1 p-2">
                    <Skeleton className="h-6 w-full" />
                    <Skeleton className="h-6 w-full" />
                    <Skeleton className="h-6 w-full" />
                  </div>
                );
              }
              if (uniqueOptions.length === 0) {
                return (
                  <div className="flex items-center gap-2 px-2.5 py-2 text-muted-foreground text-xs">
                    <Search size={12} />
                    {emptyMessage}
                  </div>
                );
              }
              return (
                <div className="max-h-48 overflow-auto">
                  {uniqueOptions.map((opt) => (
                    <button
                      aria-selected={opt.value === value}
                      className={cn(
                        "w-full px-2.5 py-1.5 text-left text-xs outline-none hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground",
                        opt.value === value &&
                          "bg-accent text-accent-foreground"
                      )}
                      id={`${id}-option-${opt.value}`}
                      key={opt.value}
                      onClick={() => handleSelect(opt)}
                      onMouseDown={(e) => e.preventDefault()}
                      role="option"
                      type="button"
                    >
                      <div className="font-medium">{opt.label}</div>
                      {opt.description && (
                        <div className="text-[10px] text-muted-foreground">
                          {opt.description}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              );
            })()}
          </div>,
          document.body
        )}
    </div>
  );
}
