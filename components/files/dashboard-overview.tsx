"use client";

import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Activity, ChevronDown, MoreHorizontal, FileImage, FileText, Film, HardDrive } from "lucide-react";
import { db } from "@/lib/storage/db";
import { formatBytes, formatDate } from "@/lib/utils/format";
import type { FileEntry } from "@/types";

const CATEGORIES = [
  { name: "Images", icon: FileImage, match: (f: FileEntry) => f.mime.startsWith("image/") },
  { name: "Videos", icon: Film, match: (f: FileEntry) => f.mime.startsWith("video/") },
  { name: "Documents", icon: FileText, match: (f: FileEntry) => f.mime.startsWith("application/pdf") || f.mime.startsWith("text/") || /document|word|sheet|presentation/.test(f.mime) },
  { name: "Other files", icon: HardDrive, match: (f: FileEntry) => !f.mime.startsWith("image/") && !f.mime.startsWith("video/") && !(f.mime.startsWith("application/pdf") || f.mime.startsWith("text/") || /document|word|sheet|presentation/.test(f.mime)) },
];

const SEGMENT_CLASSES = ["bg-zinc-200", "bg-zinc-400", "bg-zinc-600", "bg-zinc-800"];

function Donut({ values, total }: { values: number[]; total: number }) {
  let offset = 0;
  const colors = ["#e5e5e5", "#a3a3a3", "#525252", "#262626"];

  return (
    <div className="relative size-28 shrink-0">
      <svg viewBox="0 0 120 120" className="size-full -rotate-90" role="img" aria-label="Storage distribution by file category">
        <circle cx="60" cy="60" r="45" fill="none" stroke="#202020" strokeWidth="13" />
        {values.map((value, i) => {
          const length = total ? (value / total) * 282.74 : 0;
          const circle = (
            <circle
              key={i}
              cx="60"
              cy="60"
              r="45"
              fill="none"
              stroke={colors[i]}
              strokeWidth="13"
              strokeDasharray={`${length} ${282.74 - length}`}
              strokeDashoffset={-offset}
              strokeLinecap="butt"
            />
          );
          offset += length;
          return circle;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-lg font-semibold tracking-tight">{formatBytes(total)}</span>
        <span className="mt-0.5 text-[10px] text-muted-foreground">Storage used</span>
      </div>
    </div>
  );
}

export function DashboardOverview() {
  const data = useLiveQuery(async () => {
    const [files, folders] = await Promise.all([
      db.files.filter((file) => !file.trashedAt).toArray(),
      db.folders.filter((folder) => !folder.trashedAt).toArray(),
    ]);

    const values = CATEGORIES.map((category) =>
      files.filter(category.match).reduce((sum, file) => sum + file.size, 0),
    );

    const now = new Date();
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = new Date(now);
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() - (6 - i));
      const next = new Date(date);
      next.setDate(next.getDate() + 1);
      return {
        label: date.toLocaleDateString(undefined, { weekday: "short" }),
        count: files.filter((file) => file.createdAt >= date.getTime() && file.createdAt < next.getTime()).length,
      };
    });



    return {
      files,
      folders,
      values,
      days,
      total: values.reduce((sum, value) => sum + value, 0),
    };
  }, []);

  if (!data) {
    return <div className="mb-6 h-64 animate-pulse rounded-2xl border border-white/[0.07] bg-white/[0.02]" />;
  }

  const maxCount = Math.max(1, ...data.days.map((day) => day.count));

  return (
    <section className="mb-6 space-y-4" aria-label="Vault dashboard overview">
      <div className="grid items-stretch gap-4 xl:grid-cols-2">
        <article className="h-full rounded-2xl border border-white/[0.08] bg-gradient-to-br from-white/[0.045] to-white/[0.015] p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">Storage overview</p>
              <p className="mt-1 text-xs text-muted-foreground">Your files, organized by type</p>
            </div>
            <button type="button" aria-label="Storage overview options" className="rounded-lg p-2 text-muted-foreground hover:bg-white/[0.06]">
              <MoreHorizontal className="size-4" />
            </button>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-5">
            <Donut values={data.values} total={data.total} />
            <div className="min-w-40 flex-1 space-y-3">
              {CATEGORIES.map((category, i) => {
                const Icon = category.icon;
                return (
                  <div key={category.name} className="flex items-center gap-2.5 text-xs">
                    <span className={`size-2 rounded-full ${SEGMENT_CLASSES[i]}`} />
                    <Icon className="size-3.5 text-muted-foreground" />
                    <span className="flex-1 text-muted-foreground">{category.name}</span>
                    <span className="font-medium">{formatBytes(data.values[i])}</span>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-3 border-t border-white/[0.07] pt-4">
            <div><p className="text-lg font-semibold">{data.files.length}</p><p className="text-[11px] text-muted-foreground">Files</p></div>
            <div><p className="text-lg font-semibold">{data.folders.length}</p><p className="text-[11px] text-muted-foreground">Folders</p></div>
            <div><p className="text-lg font-semibold">{formatBytes(data.total)}</p><p className="text-[11px] text-muted-foreground">Used</p></div>
          </div>
        </article>

        <article className="h-full rounded-2xl border border-white/[0.08] bg-gradient-to-br from-white/[0.045] to-white/[0.015] p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">File activity</p>
              <p className="mt-1 text-xs text-muted-foreground">Files added over the last seven days</p>
            </div>
            <span className="rounded-lg border border-white/[0.08] bg-white/[0.035] px-2.5 py-1 text-[10px] text-muted-foreground">7 days</span>
          </div>
          <div className="mt-4 flex h-24 items-end gap-3">
            {data.days.map((day, i) => (
              <div key={`${day.label}-${i}`} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2">
                <span className="text-[10px] text-muted-foreground">{day.count || ""}</span>
                <div className="flex h-full w-full items-end">
                  <div
                    className="w-full rounded-t-md bg-gradient-to-t from-zinc-500 to-zinc-200 transition-all duration-500"
                    style={{ height: `${Math.max(4, (day.count / maxCount) * 100)}%` }}
                    title={`${day.count} files added`}
                  />
                </div>
                <span className="text-[10px] text-muted-foreground">{day.label}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2 border-t border-white/[0.07] pt-4 text-xs text-muted-foreground">
            <Activity className="size-3.5" />
            <span>{data.days.reduce((sum, day) => sum + day.count, 0)} files added this week</span>
          </div>
        </article>
      </div>


    </section>
  );
}


export function RecentActivity() {
  const [expanded, setExpanded] = useState(false);
  const files = useLiveQuery(() => db.files.filter((file) => !file.trashedAt).toArray(), []);

  const activity = (files ?? [])
    .flatMap((file) => [
      { file, action: "Added", timestamp: file.createdAt },
      ...(file.lastOpenedAt ? [{ file, action: "Opened", timestamp: file.lastOpenedAt }] : []),
    ])
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 5);

  return (
    <section className="mt-6 overflow-hidden rounded-xl border border-white/[0.08] bg-white/[0.02]" aria-label="Recent activity">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-xs"
      >
        <span className="flex items-center gap-2 text-muted-foreground">
          <Activity className="size-3.5" />
          Recent activity ({activity.length})
        </span>
        <span className="flex items-center gap-2 text-muted-foreground">
          {expanded ? "Hide" : "Show"}
          <ChevronDown className={`size-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} />
        </span>
      </button>
      {expanded && (
        <div className="grid gap-2 border-t border-white/[0.07] p-3 sm:grid-cols-2 lg:grid-cols-5">
          {activity.length ? activity.map((item, i) => (
            <div key={`${item.file.id}-${item.action}-${i}`} className="min-w-0 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
              <p className="truncate text-xs font-medium">{item.file.name}</p>
              <p className="mt-1 text-[10px] text-muted-foreground">{item.action} · {formatDate(item.timestamp)}</p>
              <p className="mt-2 text-[10px] text-muted-foreground">{formatBytes(item.file.size)}</p>
            </div>
          )) : (
            <p className="py-3 text-xs text-muted-foreground">No recent activity yet.</p>
          )}
        </div>
      )}
    </section>
  );
}
