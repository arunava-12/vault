"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Sidebar, MobileNav } from "@/components/sidebar/sidebar";
import { StatusBar } from "@/components/files/status-bar";
import { TransferPanel } from "@/components/upload/transfer-panel";
import { DialogHost } from "@/components/dialogs/dialog-host";
import { UnlockScreen } from "@/components/dialogs/unlock-screen";
import { Landing } from "@/components/landing/landing";
import { SessionBanner } from "@/components/files/session-banner";
import { AuthScreen } from "@/components/auth/auth-screen";
import { useAuth } from "@/stores/auth-store";
import { useSession } from "@/stores/session-store";
import { useUi } from "@/stores/ui-store";
import { hasActiveTransfers } from "@/stores/transfer-store";
import { useAutoLock } from "./use-auto-lock";
import { AccountActions } from "@/components/auth/account-actions";

export function AppShell({ children }: { children: React.ReactNode }) {
  const [showAuth, setShowAuth] = useState(false);
  const [showUnlock, setShowUnlock] = useState(false);
  const authUser = useAuth((s) => s.user);
  const authLoading = useAuth((s) => s.loading);
  const initAuth = useAuth((s) => s.init);

  const vault = useSession((s) => s.vault);
  const init = useSession((s) => s.init);
  const loadPrefs = useUi((s) => s.loadPrefs);

  useAutoLock();

  // Restore the backend authentication session.
  useEffect(() => {
    void initAuth();
  }, [initAuth]);

  // Initialize the local vault after authentication.
  useEffect(() => {
    if (!authUser) return;

    void init();
    void loadPrefs();

    void navigator.storage?.persist?.();

    const warn = (e: BeforeUnloadEvent) => {
      if (hasActiveTransfers()) e.preventDefault();
    };

    window.addEventListener("beforeunload", warn);

    return () => window.removeEventListener("beforeunload", warn);
  }, [authUser, init, loadPrefs]);

  if (authLoading || (authUser && vault === "loading")) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  if (!authUser) {
    return showAuth
      ? <AuthScreen
          onBack={() => setShowAuth(false)}
          onAuthenticated={() => setShowAuth(false)}
        />
      : <Landing onLogin={() => setShowAuth(true)} />;
  }

  if (vault !== "unlocked") {
    return (
      <div key={authUser.id} className="flex h-full min-h-0 flex-col">
        <AccountActions />
        {showUnlock && vault === "locked" ? (
          <UnlockScreen onBack={() => setShowUnlock(false)} />
        ) : (
          <Landing
            onLogin={() => setShowAuth(true)}
            onUnlock={() => setShowUnlock(true)}
          />
        )}
      </div>
    );
  }

  return (
    <AuthenticatedApp key={authUser.id}>
      {children}
    </AuthenticatedApp>
  );
}

function AuthenticatedApp({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="flex min-w-0 flex-1 flex-col">
          <SessionBanner />
          {children}
        </main>
      </div>

      <StatusBar />
      <MobileNav />
      <TransferPanel />
      <DialogHost />
    </div>
  );
}
