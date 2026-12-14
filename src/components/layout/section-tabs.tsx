import Link from "next/link";
import { cn } from "@/lib/cn";

export interface SectionTab {
  href: string;
  label: string;
}

/** Tabs that group related admin pages under one menu entry. */
export function SectionTabs({ tabs, active }: { tabs: SectionTab[]; active: string }) {
  return (
    <nav className="-mx-1 flex gap-1 overflow-x-auto pb-1" aria-label="Bereiche">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href === active ? "page" : undefined}
          className={cn(
            "whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
            t.href === active ? "bg-surface text-teal shadow-xs" : "text-muted hover:text-ink",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Einstellungen and the set-up-once pages folded under it. */
export const SETTINGS_TABS: SectionTab[] = [
  { href: "/admin/einstellungen", label: "Allgemein" },
  { href: "/admin/e-mail", label: "E-Mail" },
  { href: "/admin/abwesenheitsnotiz", label: "Abwesenheitsnotiz" },
  { href: "/admin/anmeldung", label: "Anmeldung" },
  { href: "/admin/feiertage", label: "Feiertage" },
  { href: "/admin/terminals", label: "Terminals" },
  { href: "/admin/api-zugaenge", label: "API-Zugänge" },
  { href: "/admin/benachrichtigungen", label: "Benachrichtigungen" },
  { href: "/admin/protokoll", label: "Protokoll" },
  { href: "/admin/aufbewahrung", label: "Aufbewahrung" },
];

/** Lohnexport: the monthly export and its settings. */
export const LOHNEXPORT_TABS: SectionTab[] = [
  { href: "/admin/lohnexport", label: "Export" },
  { href: "/admin/lohnexport/einstellungen", label: "Einstellungen" },
];

/** Alle Zeiten and the backfill folded under it. */
export const TIMES_TABS: SectionTab[] = [
  { href: "/admin/zeiten", label: "Monatsnachweise" },
  { href: "/admin/nachtragen", label: "Zeiten nachtragen" },
  { href: "/admin/pausen", label: "Pausen bestätigen" },
];
