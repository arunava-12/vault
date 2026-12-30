"use client";

import { useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { apiRequest } from "@/lib/api/client";
import { MIN_PASSWORD_LENGTH } from "@/lib/vault/vault";
import { useSession } from "@/stores/session-store";

type Step = "phone" | "code" | "password" | "vault";

interface StartLoginResponse {
  isCodeViaApp: boolean;
  expiresIn: number;
}

interface VerifyCodeResponse {
  authenticated: boolean;
  requiresPassword?: boolean;
  account?: {
    id: string;
    phone: string;
    username: string | null;
    firstName: string | null;
    connectedAt: string;
  };
}

export function ConnectTelegramDialog({
  onClose,
}: {
  onClose: () => void;
}) {
  const vault = useSession((s) => s.vault);
  const saveLogin = useSession((s) => s.saveLogin);

  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [viaApp, setViaApp] = useState(false);
  const [twoFa, setTwoFa] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);

    try {
      await fn();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Something went wrong. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function afterAuth() {
    if (vault === "unlocked") {
      await saveLogin();

      toast.success("Telegram connected");
      onClose();
    } else {
      setStep("vault");
    }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    await run(async () => {
      if (step === "phone") {
        const normalizedPhone = phone.replace(/[\s()-]/g, "");

        const result = await apiRequest<StartLoginResponse>(
          "/telegram/login/start",
          {
            method: "POST",
            body: JSON.stringify({
              phone: normalizedPhone,
            }),
          },
        );

        setPhone(normalizedPhone);
        setViaApp(result.isCodeViaApp);
        setCode("");
        setStep("code");
        return;
      }

      if (step === "code") {
        const result = await apiRequest<VerifyCodeResponse>(
          "/telegram/login/verify",
          {
            method: "POST",
            body: JSON.stringify({
              code: code.trim(),
            }),
          },
        );

        if (result.requiresPassword) {
          setStep("password");
          return;
        }

        if (!result.authenticated) {
          throw new Error("Telegram authentication was not completed.");
        }

        await afterAuth();
        return;
      }

      if (step === "password") {
        await apiRequest<VerifyCodeResponse>(
          "/telegram/login/password",
          {
            method: "POST",
            body: JSON.stringify({
              password: twoFa,
            }),
          },
        );

        // Never retain the Telegram 2FA password.
        setTwoFa("");

        await afterAuth();
        return;
      }

      if (step === "vault") {
        if (pw.length < MIN_PASSWORD_LENGTH) {
          throw new Error(
            `Use at least ${MIN_PASSWORD_LENGTH} characters.`,
          );
        }

        if (pw !== pw2) {
          throw new Error("Passwords don't match.");
        }

        await saveLogin(pw);

        setPw("");
        setPw2("");

        toast.success("Telegram connected and Vault encryption initialized");
        onClose();
      }
    });
  }

  function cancel() {
    // The backend expires abandoned login challenges automatically.
    setTwoFa("");
    setPw("");
    setPw2("");
    onClose();
  }

  const titles: Record<Step, [string, string]> = {
    phone: [
      "Connect Telegram",
      "Connect your personal Telegram account. Vault handles authentication securely through its backend.",
    ],
    code: [
      "Enter the code",
      viaApp
        ? 'We sent a login code to your Telegram app. Check the "Telegram" chat.'
        : "We sent a login code by SMS.",
    ],
    password: [
      "Two-step verification",
      "Your Telegram account requires an additional cloud password.",
    ],
    vault: [
      "Protect your files",
      "Your Vault password protects your file encryption key. Used Vault before? Enter the same password.",
    ],
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && step !== "vault" && cancel()}
    >
      <DialogContent
        className="sm:max-w-md"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{titles[step][0]}</DialogTitle>
            <DialogDescription>
              {titles[step][1]}
            </DialogDescription>
          </DialogHeader>

          {step === "phone" && (
            <div className="space-y-1.5">
              <Label htmlFor="phone">Phone number</Label>
              <Input
                id="phone"
                type="tel"
                autoFocus
                autoComplete="tel"
                placeholder="+91 98765 43210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
              />
              <p className="text-xs text-muted-foreground">
                Include your country code.
              </p>
            </div>
          )}

          {step === "code" && (
            <div className="space-y-1.5">
              <Label htmlFor="code">Login code</Label>
              <Input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                className="font-mono tracking-widest"
              />
              <button
                type="button"
                className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                onClick={() => {
                  setCode("");
                  setStep("phone");
                }}
              >
                Wrong number or no code? Go back
              </button>
            </div>
          )}

          {step === "password" && (
            <div className="space-y-1.5">
              <Label htmlFor="twofa">
                Telegram cloud password
              </Label>
              <Input
                id="twofa"
                type="password"
                autoFocus
                autoComplete="off"
                value={twoFa}
                onChange={(e) => setTwoFa(e.target.value)}
                required
              />
              <p className="text-xs text-muted-foreground">
                This is your Telegram two-step verification password,
                not your Vault password.
              </p>
            </div>
          )}

          {step === "vault" && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="vault-pw">
                  Vault password
                </Label>
                <Input
                  id="vault-pw"
                  type="password"
                  autoFocus
                  autoComplete="new-password"
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="vault-pw2">
                  Confirm password
                </Label>
                <Input
                  id="vault-pw2"
                  type="password"
                  autoComplete="new-password"
                  value={pw2}
                  onChange={(e) => setPw2(e.target.value)}
                  required
                />
              </div>

              <Alert>
                <ShieldCheck />
                <AlertDescription className="space-y-1 text-xs">
                  <p>
                    If you forget this password, your encrypted files
                    cannot be recovered.
                  </p>
                  <p>
                    Your password-protected file encryption key is
                    stored in your Telegram Saved Messages so other
                    devices can access your files.
                  </p>
                </AlertDescription>
              </Alert>
            </>
          )}

          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}

          <DialogFooter>
            {step !== "vault" && (
              <Button
                type="button"
                variant="ghost"
                onClick={cancel}
                disabled={busy}
              >
                Cancel
              </Button>
            )}

            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}

              {step === "phone"
                ? "Send code"
                : step === "vault"
                  ? "Encrypt & finish"
                  : "Continue"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}