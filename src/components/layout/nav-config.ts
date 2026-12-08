import {
  LayoutDashboard,
  Clock3,
  CalendarDays,
  CalendarCheck,
  Users,
  FileText,
  Settings,
  ClipboardList,
  ClipboardCheck,
  Banknote,
  UserCircle,
  type LucideIcon,
} from "lucide-react";

export type RoleKey = "EMPLOYEE" | "ADMIN";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Other pages that belong to this entry (shown as tabs there). */
  also?: string[];
}

/** Navigation every signed-in user sees (their own data). */
export const EMPLOYEE_NAV: NavItem[] = [
  { href: "/dashboard", label: "Übersicht", icon: LayoutDashboard },
  { href: "/zeiten", label: "Meine Zeiten", icon: Clock3 },
  { href: "/abwesenheit", label: "Urlaub & Abwesenheit", icon: CalendarDays },
  { href: "/konto", label: "Mein Konto", icon: UserCircle },
];

/**
 * Admin-only sections, appended after the personal section. Rarely used pages
 * sit as tabs under an entry instead of crowding the menu.
 */
export const ADMIN_NAV: NavItem[] = [
  { href: "/admin/mitarbeitende", label: "Mitarbeitende", icon: Users },
  { href: "/admin/zeiten", label: "Alle Zeiten", icon: ClipboardList, also: ["/admin/nachtragen"] },
  { href: "/admin/korrekturen", label: "Korrekturen", icon: ClipboardCheck },
  { href: "/admin/abwesenheiten", label: "Abwesenheiten", icon: CalendarCheck },
  { href: "/admin/auswertung", label: "Auswertungen", icon: FileText },
  { href: "/admin/lohnexport", label: "Lohnexport", icon: Banknote, also: ["/admin/lohnexport/einstellungen"] },
  {
    href: "/admin/einstellungen",
    label: "Einstellungen",
    icon: Settings,
    also: ["/admin/feiertage", "/admin/terminals", "/admin/api-zugaenge", "/admin/benachrichtigungen", "/admin/protokoll", "/admin/aufbewahrung"],
  },
];

export function navForRole(role: RoleKey): NavItem[] {
  return role === "ADMIN" ? [...EMPLOYEE_NAV, ...ADMIN_NAV] : EMPLOYEE_NAV;
}

/** Whether `path` belongs to a menu entry (its page, sub-pages or tab pages). */
export function isActiveNav(item: NavItem, path: string): boolean {
  return [item.href, ...(item.also ?? [])].some((h) => path === h || path.startsWith(h + "/"));
}
