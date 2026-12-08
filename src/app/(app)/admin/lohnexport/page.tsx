import type { Metadata } from "next";
import Link from "next/link";
import { formatInTimeZone } from "date-fns-tz";
import { ChevronLeft, ChevronRight, FileSpreadsheet, FileText } from "lucide-react";
import { requireAdmin } from "@/lib/session";
import { isMonthKey, loadPayrollPreview } from "@/lib/exports/payroll/loader";
import { ABSENCE_LABEL } from "@/lib/time/absence-kinds";
import { addDaysToKey, berlinDayKey, formatMonth, monthRangeOf, BUSINESS_TZ } from "@/lib/time";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionTabs, LOHNEXPORT_TABS } from "@/components/layout/section-tabs";

export const metadata: Metadata = { title: "Lohnexport" };

/** Decimal hours or days with a German decimal comma: 7.5 → "7,50". */
const de = (n: number) => n.toFixed(2).replace(".", ",");

const LINK_CLASS =
  "inline-flex items-center gap-2 rounded-xl border border-teal/30 bg-white px-3.5 py-2 text-sm font-medium text-teal hover:bg-surface";

export default async function AdminLohnexportPage({
  searchParams,
}: {
  searchParams: Promise<{ monat?: string }>;
}) {
  await requireAdmin();
  const { monat } = await searchParams;

  // The default is the last full month: the current one cannot be exported yet.
  const todayKey = berlinDayKey(new Date());
  const lastMonth = addDaysToKey(`${todayKey.slice(0, 7)}-01`, -1).slice(0, 7);
  const monthKey = monat && isMonthKey(monat) ? monat : lastMonth;
  const anchor = `${monthKey}-01`;
  const prevMonth = addDaysToKey(anchor, -1).slice(0, 7);
  const nextMonth = addDaysToKey(monthRangeOf(anchor).to, 1).slice(0, 7);

  const preview = await loadPayrollPreview(monthKey);
  const { month, target, lastExport, closedSinceExport } = preview;
  const blocked = month.problems.length > 0;

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-medium tracking-tight text-ink">Lohnexport</h1>
        <SectionTabs tabs={LOHNEXPORT_TABS} active="/admin/lohnexport" />
      </header>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="text-base">{formatMonth(anchor)}</CardTitle>
            <div className="flex items-center gap-1">
              <Link
                href={`/admin/lohnexport?monat=${prevMonth}`}
                className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink"
                aria-label="Vormonat"
              >
                <ChevronLeft className="h-4 w-4" />
              </Link>
              <Link
                href={`/admin/lohnexport?monat=${nextMonth}`}
                className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink"
                aria-label="Folgemonat"
              >
                <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
          <CardDescription>
            {target ? `Lohnprogramm: ${target.label}` : "Kein Lohnprogramm eingerichtet"}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {!target ? (
            <div className="space-y-3 text-sm text-muted">
              <p>
                Es ist noch kein Lohnprogramm gewählt, deshalb gibt es keine Lohnexport-Datei. Die Zieldatei und
                die Zuordnung der Lohnarten legen Sie in den Einstellungen fest.
              </p>
              <Link href="/admin/lohnexport/einstellungen" className="font-medium text-teal hover:underline">
                Zu den Lohnexport-Einstellungen
              </Link>
            </div>
          ) : (
            <>
              {blocked && (
                <div className="space-y-2 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">
                  <p className="font-medium">
                    Der Export ist gesperrt, bis diese Punkte behoben sind:
                  </p>
                  <ul className="list-disc space-y-1 pl-5">
                    {month.problems.map((p, i) => (
                      <li key={i}>{p.message}</li>
                    ))}
                  </ul>
                </div>
              )}

              {month.notices.length > 0 && (
                <div className="space-y-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  <p className="font-medium">Hinweise (werden nicht exportiert):</p>
                  <ul className="list-disc space-y-1 pl-5">
                    {month.notices.map((n, i) => (
                      <li key={i}>{n.message}</li>
                    ))}
                  </ul>
                </div>
              )}

              {!blocked && (
                <div className="flex flex-wrap gap-2">
                  <a href={`/api/admin/export/lohn?monat=${monthKey}`} className={LINK_CLASS}>
                    <FileText className="h-4 w-4" />
                    Lohnexport herunterladen
                  </a>
                </div>
              )}

              {target.id === "datev-lug" && (
                <div className="space-y-1">
                  <a href="/api/admin/export/lohn?datei=ini" className={LINK_CLASS}>
                    <FileSpreadsheet className="h-4 w-4" />
                    Formatbeschreibung (INI)
                  </a>
                  <p className="text-xs text-muted">
                    Beschreibt das Format für den Import in DATEV Lohn und Gehalt; die Datei genügt einmal im Programm.
                  </p>
                </div>
              )}

              <div className="space-y-1 text-sm">
                {lastExport ? (
                  <p className="text-muted">
                    Zuletzt exportiert am {formatInTimeZone(lastExport.at, BUSINESS_TZ, "dd.MM.yyyy, HH:mm")} von{" "}
                    {lastExport.byName ?? "unbekannt"}
                    {lastExport.employees !== null
                      ? `, ${lastExport.employees === 1 ? "1 Person" : `${lastExport.employees} Personen`} mit Lohndaten`
                      : ""}.
                  </p>
                ) : (
                  <p className="text-muted">Für diesen Monat wurde noch nichts exportiert.</p>
                )}
                {closedSinceExport && (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
                    Nach dem letzten Export wurde dieser Monat erneut abgeschlossen. Die Datei kann vom aktuellen
                    Stand abweichen; bitte neu herunterladen.
                  </p>
                )}
              </div>

              {month.employees.length === 0 ? (
                <p className="text-sm text-muted">In diesem Monat gibt es niemanden zu exportieren.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-y border-black/[0.06] text-left text-xs uppercase tracking-wide text-muted">
                        <th className="px-3 py-2 font-medium">Name</th>
                        <th className="px-3 py-2 font-medium">Personalnummer</th>
                        <th className="px-3 py-2 text-right font-medium">Arbeitsstunden (Stundenlohn)</th>
                        <th className="px-3 py-2 text-right font-medium">Überstunden-Auszahlung (Std)</th>
                        <th className="px-3 py-2 font-medium">Abwesenheiten</th>
                      </tr>
                    </thead>
                    <tbody>
                      {month.employees.map((e) => (
                        <tr key={e.userId} className="border-b border-black/[0.06] last:border-0">
                          <td className="px-3 py-2 text-ink">{e.name}</td>
                          <td className="px-3 py-2">
                            {e.personnelNumber ?? <span className="text-muted">–</span>}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {e.paidHourly ? de(e.workedHours) : <span className="text-muted">–</span>}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {e.overtimePayoutHours > 0 ? de(e.overtimePayoutHours) : <span className="text-muted">–</span>}
                          </td>
                          <td className="px-3 py-2 text-muted">
                            {e.absenceTotals.length === 0
                              ? "–"
                              : e.absenceTotals
                                  .map((t) => `${ABSENCE_LABEL[t.kind]} ${de(t.days)} Tage`)
                                  .join(", ")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
