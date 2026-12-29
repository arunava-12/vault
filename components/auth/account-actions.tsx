"use client";

import { LogOut } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/stores/auth-store";
import { useSession } from "@/stores/session-store";
import { Button } from "@/components/ui/button";

export function AccountActions() {
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const lock = useSession((s) => s.lock);

  async function handleLogout() {
    try {
      await lock();
      await logout();
      toast.success("Signed out successfully");
    } catch (error) {
      console.error("Logout failed:", error);
      toast.error("Unable to sign out. Please try again.");
    }
  }

  if (!user) return null;

  return (
    <div className="fixed right-4 top-4 z-50 flex items-center gap-3 rounded-xl border bg-background/90 p-2 shadow-lg backdrop-blur">
      <span className="hidden max-w-48 truncate text-xs text-muted-foreground sm:block">
        {user.email}
      </span>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => void handleLogout()}
      >
        <LogOut className="size-4" />
        Sign out
      </Button>
    </div>
  );
}
