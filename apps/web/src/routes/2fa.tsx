import { useNavigate } from "@tanstack/react-router";
import { createFileRoute } from "@tanstack/react-router";
import { Button } from "@wellfit-emr/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@wellfit-emr/ui/components/card";
import { Input } from "@wellfit-emr/ui/components/input";
import { Label } from "@wellfit-emr/ui/components/label";
import {
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@wellfit-emr/ui/components/tabs";
import { KeyRound, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import Loader from "@/components/loader";
import { authClient } from "@/lib/auth-client";

export const Route = createFileRoute("/2fa")({
  component: TwoFactorVerifyPage,
});

function TwoFactorVerifyPage() {
  const navigate = useNavigate();
  const { data: session, isPending } = authClient.useSession();
  const [totpCode, setTotpCode] = useState("");
  const [backupCode, setBackupCode] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = "Verificación 2FA | WellFit EMR";
    return () => {
      document.title = "WellFit EMR";
    };
  }, []);

  useEffect(() => {
    if (!isPending && !session) {
      navigate({ to: "/login" });
    }
  }, [isPending, session, navigate]);

  async function handleVerifyTotp() {
    if (!totpCode.trim()) {
      toast.error("Ingrese el código de su autenticador.");
      return;
    }
    setBusy(true);
    const { error } = await authClient.twoFactor.verifyTotp({
      code: totpCode.trim(),
      trustDevice: true,
    });
    setBusy(false);
    if (error) {
      toast.error(error.message || "Código incorrecto.");
      return;
    }
    toast.success("Verificación completada.");
    navigate({ to: "/" });
  }

  async function handleVerifyBackupCode() {
    if (!backupCode.trim()) {
      toast.error("Ingrese un código de respaldo.");
      return;
    }
    setBusy(true);
    const { error } = await authClient.twoFactor.verifyBackupCode({
      code: backupCode.trim(),
      trustDevice: true,
    });
    setBusy(false);
    if (error) {
      toast.error(error.message || "Código de respaldo incorrecto.");
      return;
    }
    toast.success("Verificación completada.");
    navigate({ to: "/" });
  }

  if (isPending) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <Loader />
      </div>
    );
  }

  return (
    <div className="flex min-h-svh items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-sm bg-primary/10 text-primary">
            <ShieldCheck size={20} />
          </div>
          <CardTitle>Verificación en dos pasos</CardTitle>
          <CardDescription>
            Use su aplicación autenticadora o un código de respaldo para
            continuar.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="totp">
            <TabsList className="mb-4 w-full">
              <TabsTab className="flex-1" value="totp">
                <ShieldCheck size={14} />
                Autenticador
              </TabsTab>
              <TabsTab className="flex-1" value="backup">
                <KeyRound size={14} />
                Código de respaldo
              </TabsTab>
            </TabsList>

            <TabsPanel className="space-y-4" value="totp">
              <div className="space-y-2">
                <Label htmlFor="login-totp">Código TOTP</Label>
                <Input
                  autoComplete="one-time-code"
                  id="login-totp"
                  inputMode="numeric"
                  maxLength={6}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="000000"
                  value={totpCode}
                />
              </div>
              <Button
                className="w-full"
                disabled={busy}
                onClick={handleVerifyTotp}
                type="button"
              >
                {busy ? "Verificando..." : "Verificar y continuar"}
              </Button>
            </TabsPanel>

            <TabsPanel className="space-y-4" value="backup">
              <div className="space-y-2">
                <Label htmlFor="login-backup-code">Código de respaldo</Label>
                <Input
                  autoComplete="off"
                  id="login-backup-code"
                  onChange={(e) => setBackupCode(e.target.value)}
                  placeholder="Ingrese un código de respaldo"
                  value={backupCode}
                />
              </div>
              <Button
                className="w-full"
                disabled={busy}
                onClick={handleVerifyBackupCode}
                type="button"
              >
                {busy ? "Verificando..." : "Usar código de respaldo"}
              </Button>
            </TabsPanel>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
