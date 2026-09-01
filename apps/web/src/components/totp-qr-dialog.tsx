import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { QrCode } from "lucide-react";
import { QRCode } from "react-qr-code";

function extractTotpSecret(totpUri: string): string | null {
  try {
    return new URL(totpUri).searchParams.get("secret");
  } catch {
    return null;
  }
}

interface TotpQrDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  totpUri: string;
}

export function TotpQrDialog({
  open,
  onOpenChange,
  totpUri,
}: TotpQrDialogProps) {
  const secret = extractTotpSecret(totpUri);

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Escanear código QR</DialogTitle>
          <DialogDescription>
            Abra su aplicación autenticadora (Google Authenticator, 1Password,
            etc.) y escanee este código para vincular su cuenta.
          </DialogDescription>
        </DialogHeader>

        <div className="flex justify-center rounded-sm border bg-white p-4">
          <QRCode
            aria-label="Código QR para autenticación en dos pasos"
            level="M"
            size={200}
            value={totpUri}
          />
        </div>

        {secret ? (
          <div className="space-y-1">
            <p className="text-muted-foreground text-xs">
              Si no puede escanear el código, ingrese esta clave manualmente:
            </p>
            <p className="break-all rounded-sm border bg-muted/40 p-2 text-center font-mono text-sm tracking-wider">
              {secret}
            </p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface TotpQrDialogTriggerProps {
  disabled?: boolean;
  onClick: () => void;
}

export function TotpQrDialogTrigger({
  onClick,
  disabled,
}: TotpQrDialogTriggerProps) {
  return (
    <Button
      className="gap-1.5"
      disabled={disabled}
      onClick={onClick}
      type="button"
      variant="outline"
    >
      <QrCode aria-hidden size={16} />
      Ver código QR
    </Button>
  );
}
