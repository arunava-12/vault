"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import {
  Clock,
  FolderClosed,
  Lock,
  LogOut,
  Settings,
  Star,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { ConnectionPill } from "@/components/files/connection-pill";
import { useSession } from "@/stores/session-store";
import { useAuth } from "@/stores/auth-store";
import { cn } from "@/lib/utils";
import { spring } from "@/lib/motion";

const NAV = [
  { href: "/", label: "My Files", icon: FolderClosed },
  { href: "/recent", label: "Recent", icon: Clock },
  { href: "/favorites", label: "Favorites", icon: Star },
  { href: "/trash", label: "Trash", icon: Trash2 },
];

const SECONDARY = [
  { href: "/settings", label: "Settings", icon: Settings },
];

export function Sidebar() {
  const path = usePathname().replace(/\/$/, "") || "/";
  const vault = useSession((s) => s.vault);
  const lock = useSession((s) => s.lock);
  const account = useSession((s) => s.account);
  const tg = useSession((s) => s.tg);
  const authUser = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);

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

  const item = ({ href, label, icon: Icon }: (typeof NAV)[number]) => (
    <Link
      key={href}
      href={href}
      className={cn(
        "relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground",
        path === href && "font-medium text-foreground",
      )}
    >
      {path === href && (
        <motion.span
          layoutId="nav-pill"
          transition={spring}
          className="absolute inset-0 rounded-md bg-accent shadow-card"
        />
      )}
      <Icon className="relative size-4" />
      <span className="relative">{label}</span>
    </Link>
  );

  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-border/70 bg-sidebar md:flex">
      <div className="flex h-16 items-center gap-2.5 px-5">
        <Logo />
        <span className="text-[15px] font-semibold tracking-tight">Vault</span>
      </div>

      <nav className="flex flex-col gap-1 px-3 pt-3">{NAV.map(item)}</nav>

      <div className="mx-4 my-3 border-t" />

      <nav className="flex flex-col gap-0.5 px-2">
        {SECONDARY.map(item)}
      </nav>

      <div className="mt-auto border-t p-3">
        <div className="mb-3 flex items-center justify-between gap-2">
          {tg === "connected" && account ? (
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="relative grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-b from-foreground/15 to-foreground/5 text-xs font-semibold shadow-card">
                {(account.firstName || account.username || "?")
                  .slice(0, 1)
                  .toUpperCase()}
                <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-sidebar bg-success" />
              </span>

              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">
                  {[account.firstName, account.lastName]
                    .filter(Boolean)
                    .join(" ") || account.username}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  Telegram connected
                </span>
              </span>
            </div>
          ) : (
            <ConnectionPill />
          )}

          {vault === "unlocked" && (
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={() => void lock()}
              title="Lock Vault"
              aria-label="Lock Vault"
            >
              <Lock className="size-4" />
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2 border-t pt-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium">Vault account</p>
            <p className="truncate text-xs text-muted-foreground">
              {authUser?.email}
            </p>
          </div>

          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0"
            onClick={() => void handleLogout()}
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="size-4" />
          </Button>
        </div>
      </div>
    </aside>
  );
}

/** Compact nav for small screens. */
export function MobileNav() {
  const path = usePathname().replace(/\/$/, "") || "/";

  return (
    <nav className="flex border-t bg-sidebar md:hidden">
      {[...NAV, ...SECONDARY].map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          className={cn(
            "relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] text-muted-foreground transition-colors",
            path === href && "text-foreground",
          )}
        >
          {path === href && (
            <motion.span
              layoutId="mobile-nav-pill"
              transition={spring}
              className="absolute inset-x-3 top-0 h-0.5 rounded-full bg-foreground"
            />
          )}
          <Icon className="size-4" />
          {label}
        </Link>
      ))}
    </nav>
  );
}