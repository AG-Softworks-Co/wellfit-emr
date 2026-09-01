import { Outlet } from "@tanstack/react-router";

import { CommandPalette } from "@/components/command-palette";
import { ImpersonationBanner } from "@/components/impersonation-banner";
import { MfaEnrollmentBanner } from "@/components/mfa-enrollment-banner";
import { Topbar } from "@/components/topbar";

import { Sidebar } from "./sidebar";

export function AppShell({ children }: { children?: React.ReactNode }) {
  return (
    <div className="flex h-svh">
      {/* `contents` mantiene intacto el layout flex; al imprimir se ocultan. */}
      <div className="contents" data-print-hidden="true">
        <Sidebar />
      </div>
      <div className="flex flex-1 flex-col overflow-hidden bg-background">
        <div className="contents" data-print-hidden="true">
          <Topbar />
          <ImpersonationBanner />
          <MfaEnrollmentBanner />
        </div>
        <main className="flex-1 overflow-auto">{children ?? <Outlet />}</main>
      </div>
      <CommandPalette />
    </div>
  );
}
