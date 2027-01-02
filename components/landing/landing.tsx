"use client";
import { motion } from "motion/react";
import { ArrowRight, Eye, FolderTree, Infinity as InfinityIcon, KeyRound, Lock, RotateCcw, Server, ShieldCheck, Star, Zap } from "lucide-react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { DialogHost } from "@/components/dialogs/dialog-host";
import { useUi } from "@/stores/ui-store";
import { useAuth } from "@/stores/auth-store";
import { easeOut, fadeUp } from "@/lib/motion";
import { AppPreview } from "./app-preview";

const FEATURES = [
  { icon: InfinityIcon, title: "Your personal file space", text: "Telegram has no total storage cap. Keep everything, with files up to 2 GB each (4 GB with Premium)." },
  { icon: Lock, title: "Encrypted file storage", text: "Every file is encrypted with AES-256-GCM in your browser before upload. Telegram only stores unreadable data." },
  { icon: FolderTree, title: "Real folders", text: "Create, nest and rename folders, drag files between them, or drop a whole folder in and keep its structure." },
  { icon: Zap, title: "Fast, resumable uploads", text: "Parallel 512 KB parts, automatic retries on flaky networks, and big uploads pick up where they left off." },
  { icon: Eye, title: "Built-in previews", text: "Thumbnails in the grid, plus images, videos, audio, PDFs and text right in the app." },
  { icon: Star, title: "Favorites, Recent & Trash", text: "Star what you use often, jump back to what you opened lately, restore what you deleted by mistake." },
  { icon: RotateCcw, title: "Backup & any device", text: "Export your index to JSON, sign in on another device with the same password, and everything opens there too." },
  { icon: KeyRound, title: "Your Telegram account", text: "You connect with your own Telegram API keys. No shared app, no middleman, nothing tying your account to anyone else's." },
];

const STEPS = [
  { n: "1", title: "Connect Telegram", text: "Create an API ID and hash at my.telegram.org in under a minute. They stay encrypted on your device." },
  { n: "2", title: "Sign in & set a password", text: "Log in to Telegram right here, then pick a vault password. It locks your session and your files." },
  { n: "3", title: "Drop your files", text: "They're encrypted in your browser and land in your own Saved Messages. That's your drive now." },
];

const FAQ = [
  ["Is it really unlimited?", "Telegram doesn't cap how much you store in total. The only limit is per file: 2 GB, or 4 GB with Telegram Premium."],
  ["Can Telegram see my files?", "No. Files are encrypted before they leave your browser and uploaded under random names. Telegram stores ciphertext it can't open."],
  ["What if I forget my password?", "Your encrypted files can't be recovered: not by you, Telegram, or us. Pick something you'll remember, or keep it in a password manager."],
  ["Does Vault use a backend?", "Yes. Vault uses a backend service to manage Telegram file operations. Your files are encrypted on your device before upload, and the backend handles the encrypted file data."],
];

const section = { initial: "hidden", whileInView: "show", viewport: { once: true, margin: "-80px" }, variants: { show: { transition: { staggerChildren: 0.07 } } } } as const;

export function Landing({ onLogin, onUnlock }: { onLogin: () => void; onUnlock?: () => void }) {
  const open = useUi((s) => s.open);
  const authUser = useAuth((s) => s.user);
  const actionLabel = authUser ? "Connect Telegram" : "Login";
  const connect = () => {
    if (authUser) open({ kind: "connect" });
    else onLogin();
  };

  return (
    <div className="h-full overflow-y-auto scroll-smooth bg-background">
      <header className="sticky top-0 z-30 px-4 pt-4 md:px-6">
        <nav className="mx-auto flex h-14 max-w-6xl items-center gap-6 rounded-2xl border border-white/[0.08] bg-black/85 px-4 shadow-[0_8px_32px_rgba(0,0,0,0.45)] backdrop-blur-2xl md:px-6">
          <a href="#top" className="flex items-center gap-2 text-base font-semibold tracking-tight"><Logo /> vault<span className="ml-0.5 size-1.5 rounded-full bg-foreground" /></a>
          <div className="hidden items-center gap-6 text-[13px] text-muted-foreground md:flex">
            <a href="#features" className="transition-colors hover:text-foreground">Features</a>
            <a href="#how" className="transition-colors hover:text-foreground">How it works</a>
            <a href="#privacy" className="transition-colors hover:text-foreground">Privacy</a>
            <a href="#faq" className="transition-colors hover:text-foreground">FAQ</a>
          </div>
          <Button size="sm" className="ml-auto rounded-xl px-4" onClick={connect}>{actionLabel} <ArrowRight /></Button>
        </nav>
      </header>

      <main id="top">
        {/* Hero */}
        <section className="relative isolate overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[680px] bg-[radial-gradient(ellipse_55%_45%_at_50%_0%,rgba(255,255,255,0.09),transparent_72%)]" />
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[680px] opacity-[0.12] [background-image:linear-gradient(rgba(255,255,255,0.08)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.08)_1px,transparent_1px)] [background-size:64px_64px] [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" />
          <motion.div {...section} animate="show" className="relative mx-auto max-w-6xl px-4 pt-24 pb-16 text-center md:px-6 md:pt-32">
            <motion.p variants={fadeUp} className="mx-auto inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground shadow-card">
              <ShieldCheck className="size-3.5 text-foreground" /> Private by design · Powered by Telegram
            </motion.p>
            <motion.h1 variants={fadeUp} className="mx-auto mt-8 max-w-5xl text-5xl font-semibold leading-[0.98] tracking-[-0.065em] text-balance sm:text-6xl md:text-8xl">
              Your files deserve
              <br className="hidden sm:block" /> a better <span className="text-muted-foreground">space.</span>
            </motion.h1>
            <motion.p variants={fadeUp} className="mx-auto mt-7 max-w-xl text-base leading-7 text-pretty text-muted-foreground md:text-lg">
              A private, beautifully organized file space. Encrypted on your device and powered by your own Telegram storage.
            </motion.p>
            <motion.div variants={fadeUp} className="mt-9 flex flex-wrap justify-center gap-3">
              <Button size="lg" className="h-12 rounded-xl px-6 text-sm" onClick={connect}>{actionLabel} <ArrowRight /></Button>
              {authUser && onUnlock && (
                <Button size="lg" variant="outline" className="h-12 rounded-xl px-6" onClick={onUnlock}>
                  <Lock /> Unlock Existing Vault
                </Button>
              )}
              <Button size="lg" variant="outline" className="h-12 rounded-xl border-white/10 bg-white/[0.03] px-6" asChild><a href="#how">Explore Vault</a></Button>
            </motion.div>
            <motion.div initial={{ opacity: 0, y: 40, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.8, delay: 0.25, ease: easeOut }} className="relative mx-auto mt-20 max-w-5xl">
              <div aria-hidden className="absolute -inset-x-12 -top-16 bottom-0 -z-10 rounded-[3rem] bg-[radial-gradient(ellipse_at_center,rgba(255,255,255,0.09),transparent_68%)] blur-2xl" />
              <AppPreview />
            </motion.div>
          </motion.div>
        </section>

        {/* Features */}
        <motion.section id="features" {...section} className="mx-auto max-w-6xl scroll-mt-14 px-4 py-20 md:px-6">
          <motion.div variants={fadeUp} className="mb-12 flex flex-col items-center text-center">
            <span className="mb-4 text-[11px] font-medium uppercase tracking-[0.22em] text-muted-foreground">01 / The experience</span>
            <h2 className="text-4xl font-semibold tracking-[-0.045em] md:text-5xl">Everything in its place.</h2>
            <p className="mx-auto mt-4 max-w-lg text-base leading-7 text-muted-foreground">The simplicity of a familiar file manager, with the privacy and flexibility of your own storage.</p>
          </motion.div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <motion.div key={title} variants={fadeUp} className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-gradient-to-b from-white/[0.045] to-white/[0.015] p-6 shadow-card transition-all duration-300 hover:-translate-y-1 hover:border-white/[0.16] hover:from-white/[0.07] hover:shadow-lift">
                <span className="grid size-10 place-items-center rounded-xl border border-white/10 bg-white/[0.045] shadow-card transition-all duration-300 group-hover:border-white/20 group-hover:bg-white/[0.09] group-hover:scale-105"><Icon className="size-4" /></span>
                <h3 className="mt-5 font-medium tracking-tight">{title}</h3>
                <p className="mt-2 text-[13px] leading-6 text-muted-foreground">{text}</p>
              </motion.div>
            ))}
          </div>
        </motion.section>

        {/* How it works */}
        <motion.section id="how" {...section} className="mx-auto max-w-6xl scroll-mt-14 px-4 py-20 md:px-6">
          <motion.div variants={fadeUp} className="mb-12 flex flex-col items-center text-center">
            <span className="mb-4 text-[11px] font-medium uppercase tracking-[0.22em] text-muted-foreground">02 / Get started</span>
            <h2 className="text-4xl font-semibold tracking-[-0.045em] md:text-5xl">Three steps. That's it.</h2>
            <p className="mt-4 max-w-lg text-base leading-7 text-muted-foreground">Connect your account, secure your Vault, and bring your files together.</p>
          </motion.div>
          <div className="grid gap-3 md:grid-cols-3">
            {STEPS.map((s) => (
              <motion.div key={s.n} variants={fadeUp} className="group rounded-2xl border border-white/[0.07] bg-gradient-to-b from-white/[0.045] to-white/[0.015] p-7 shadow-card transition-all duration-300 hover:-translate-y-1 hover:border-white/[0.16] hover:shadow-lift">
                <span className="font-mono text-xs tracking-widest text-muted-foreground">STEP 0{s.n}</span>
                <div className="mt-5 h-px w-10 bg-foreground/40 transition-all duration-300 group-hover:w-16 group-hover:bg-foreground" />
                <h3 className="mt-5 text-lg font-medium tracking-tight">{s.title}</h3>
                <p className="mt-2 text-[13px] leading-6 text-muted-foreground">{s.text}</p>
              </motion.div>
            ))}
          </div>
        </motion.section>

        {/* Privacy */}
        <motion.section id="privacy" {...section} className="mx-auto max-w-6xl scroll-mt-14 px-4 py-20 md:px-6">
          <motion.div variants={fadeUp} className="relative overflow-hidden rounded-3xl border border-white/[0.09] bg-gradient-to-br from-white/[0.055] via-[#080808] to-black p-8 shadow-[0_24px_80px_rgba(0,0,0,0.55)] md:p-12">
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_80%_at_100%_0%,rgba(255,255,255,0.07),transparent_70%)]" />
            <div className="relative grid gap-10 md:grid-cols-2">
              <div>
                <span className="mb-4 block text-[11px] font-medium uppercase tracking-[0.22em] text-muted-foreground">03 / Privacy first</span>
                <h2 className="text-4xl font-semibold tracking-[-0.045em] md:text-5xl">Privacy is built in.</h2>
                <p className="mt-4 text-muted-foreground">Your files are encrypted on your device before upload. Vault's backend coordinates Telegram operations while your stored file content remains encrypted.</p>
              </div>
              <ul className="space-y-4 text-sm">
                {[
                  [Lock, "AES-256-GCM encryption in your browser, with thumbnails sealed inside each file."],
                  [Server, "Files are stored in your own Telegram Saved Messages."],
                  [KeyRound, "Your session and API keys stay encrypted on your device (PBKDF2, 600,000 rounds)."],
                  [ShieldCheck, "Backend-managed Telegram operations, with file encryption performed on your device."],
                ].map(([Icon, text]) => {
                  const I = Icon as typeof Lock;
                  return (
                    <li key={text as string} className="flex gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.045]"><I className="size-3.5" /></span>
                      <span className="pt-1 text-[13px] leading-6 text-muted-foreground">{text as string}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </motion.div>
        </motion.section>

        {/* FAQ */}
        <motion.section id="faq" {...section} className="mx-auto max-w-3xl scroll-mt-14 px-4 py-20 md:px-6">
          <motion.div variants={fadeUp} className="mb-10 text-center">
            <span className="mb-4 block text-[11px] font-medium uppercase tracking-[0.22em] text-muted-foreground">04 / Good to know</span>
            <h2 className="text-4xl font-semibold tracking-[-0.045em] md:text-5xl">A few answers.</h2>
          </motion.div>
          <div className="mt-10 space-y-2">
            {FAQ.map(([q, a]) => (
              <motion.details key={q} variants={fadeUp} className="group rounded-xl border border-white/[0.07] bg-white/[0.025] px-5 py-4 transition-all duration-200 hover:border-white/[0.14] hover:bg-white/[0.04] open:border-white/[0.14] open:bg-white/[0.045] open:shadow-lift">
                <summary className="flex cursor-pointer list-none items-center justify-between font-medium">
                  {q}
                  <span className="text-muted-foreground transition-transform duration-200 group-open:rotate-45">+</span>
                </summary>
                <p className="mt-2 text-sm text-muted-foreground">{a}</p>
              </motion.details>
            ))}
          </div>
        </motion.section>

        {/* Final CTA */}
        <motion.section {...section} className="mx-auto max-w-6xl px-4 pt-10 pb-24 text-center md:px-6">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-24 mx-auto h-72 max-w-3xl rounded-full bg-white/[0.045] blur-[100px]" />
          <motion.h2 variants={fadeUp} className="relative text-4xl font-semibold tracking-[-0.05em] md:text-6xl">Your files. Your space.<br />Your control.</motion.h2>
          <motion.p variants={fadeUp} className="relative mx-auto mt-5 max-w-md text-sm leading-6 text-muted-foreground">Bring everything together in a private space built around the way you work.</motion.p>
          <motion.div variants={fadeUp} className="mt-8">
            <Button size="lg" className="h-12 rounded-xl px-6" onClick={connect}>{actionLabel} <ArrowRight /></Button>
          </motion.div>
        </motion.section>
      </main>

      <footer className="border-t border-white/[0.07] bg-white/[0.015]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-8 text-xs text-muted-foreground md:px-6">
          <span className="flex items-center gap-2"><Logo className="size-4" /> vault</span>
          <a href="#privacy" className="hover:text-foreground">Privacy</a>
          <span className="ml-auto">Your files. Your Telegram. Your Vault.</span>
        </div>
      </footer>

      <DialogHost />
    </div>
  );
}
