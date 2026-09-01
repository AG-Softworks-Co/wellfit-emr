import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { AlertTriangle, Loader2, ShieldCheck } from "lucide-react";

/**
 * Confirmación explícita para acciones destructivas o irreversibles.
 * `details` recibe el contexto concreto de lo que se va a afectar.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  details,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  destructive = false,
  loading = false,
  onConfirm,
}: {
  cancelLabel?: string;
  confirmLabel?: string;
  description: string;
  destructive?: boolean;
  details?: React.ReactNode;
  loading?: boolean;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  title: string;
}) {
  const Icon = destructive ? AlertTriangle : ShieldCheck;

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-lg overflow-hidden p-0">
        {/* Banda superior: color según la severidad de la acción. */}
        <div
          className={cn(
            "flex items-start gap-3 border-b px-5 py-4",
            destructive
              ? "border-red-500/20 bg-red-500/5"
              : "border-primary/20 bg-primary/5"
          )}
        >
          <div
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-sm",
              destructive
                ? "bg-red-600 text-white"
                : "bg-primary text-primary-foreground"
            )}
          >
            <Icon size={20} />
          </div>
          <div className="min-w-0 space-y-1 pr-6 text-left">
            <DialogTitle className="text-base">{title}</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {description}
            </DialogDescription>
          </div>
        </div>

        {details && <div className="px-5 py-4 text-xs">{details}</div>}

        <div
          className={cn(
            "flex justify-end gap-2 border-t bg-muted/30 px-5 py-3",
            !details && "border-t-0"
          )}
        >
          <Button
            disabled={loading}
            onClick={() => onOpenChange(false)}
            type="button"
            variant="outline"
          >
            {cancelLabel}
          </Button>
          <Button
            className={cn(
              destructive && "bg-red-600 text-white hover:bg-red-700"
            )}
            disabled={loading}
            onClick={onConfirm}
            type="button"
          >
            {loading && <Loader2 className="mr-2 animate-spin" size={14} />}
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
