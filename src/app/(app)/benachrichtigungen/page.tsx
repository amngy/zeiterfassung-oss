import type { Metadata } from "next";
import Link from "next/link";
import { Bell } from "lucide-react";
import { requireUser } from "@/lib/session";
import { listInbox } from "@/lib/notify/inbox";
import { GROUP_LABEL, GROUP_ORDER, type KindGroup } from "@/lib/notify/catalogue";
import { berlinDayKey, formatClock, formatDayKey } from "@/lib/time";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import { markAllReadAction, openNotificationAction } from "./actions";

export const metadata: Metadata = { title: "Benachrichtigungen" };

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ kategorie?: string }> }) {
  const { kategorie } = await searchParams;
  const user = await requireUser();
  const group = GROUP_ORDER.find((g) => g === kategorie);
  const items = await listInbox(user.id, user.role, group);
  const unread = items.filter((i) => !i.read && !i.resolved).length;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-medium tracking-tight text-ink">Benachrichtigungen</h1>
          <p className="text-sm text-muted">
            {unread > 0 ? `${unread} ungelesen.` : "Alles gelesen."}{" "}
            <Link href="/konto/benachrichtigungen" className="font-medium text-teal underline underline-offset-2">
              Einstellungen
            </Link>
          </p>
        </div>
        {unread > 0 && (
          <form action={markAllReadAction}>
            <Button type="submit" variant="outline" size="sm">
              Alle als gelesen markieren
            </Button>
          </form>
        )}
      </header>

      {user.role === "ADMIN" && <GroupFilter active={group} />}

      {items.length === 0 ? (
        <div className="rounded-2xl border border-black/[0.06] bg-surface px-4 py-12 text-center text-muted shadow-card">
          <Bell className="mx-auto mb-2 h-5 w-5" aria-hidden />
          Keine Benachrichtigungen.
        </div>
      ) : (
        <ul className="divide-y divide-black/[0.06] overflow-hidden rounded-2xl border border-black/[0.06] shadow-card">
          {items.map((i) => (
            <li key={i.id} className={cn(!i.read && !i.resolved ? "bg-teal/5" : "bg-white")}>
              <form action={openNotificationAction}>
                <input type="hidden" name="id" value={i.id} />
                <button
                  type="submit"
                  className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-surface focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-teal/30"
                >
                  <span
                    className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", !i.read && !i.resolved ? "bg-teal" : "bg-transparent")}
                    aria-hidden
                  />
                  <span className={cn("min-w-0 flex-1", i.resolved && "opacity-60")}>
                    <span className={cn("block text-sm text-ink", !i.read && !i.resolved && "font-semibold")}>
                      {i.title}
                      {!i.read && !i.resolved && <span className="sr-only"> (ungelesen)</span>}
                    </span>
                    {i.body && <span className="block text-sm text-muted">{i.body}</span>}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted">
                    <span>
                      {formatDayKey(berlinDayKey(i.createdAt))}, {formatClock(i.createdAt)}
                    </span>
                    {i.resolved && <Badge tone="neutral">erledigt</Badge>}
                  </span>
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
      {items.length >= 100 && <p className="text-xs text-muted">Die 100 neuesten Einträge.</p>}
    </div>
  );
}

function GroupFilter({ active }: { active?: KindGroup }) {
  const chip = (href: string, label: string, on: boolean) => (
    <Link
      key={href}
      href={href}
      aria-current={on ? "page" : undefined}
      className={cn(
        "whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
        on ? "bg-surface text-teal shadow-xs" : "text-muted hover:text-ink",
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav className="-mx-1 flex gap-1 overflow-x-auto pb-1" aria-label="Kategorie">
      {chip("/benachrichtigungen", "Alle", !active)}
      {GROUP_ORDER.map((g) => chip(`/benachrichtigungen?kategorie=${g}`, GROUP_LABEL[g], active === g))}
    </nav>
  );
}
