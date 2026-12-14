import type { Metadata } from "next";
import Link from "next/link";
import { SectionTabs, TIMES_TABS } from "@/components/layout/section-tabs";
import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/db";
import { getRecentNoBreakRuns } from "@/lib/bulk-no-break";
import { addDaysToKey, berlinDayKey, formatDayKey } from "@/lib/time";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PauseForm } from "./pause-form";
import { RevertNoBreakForm } from "./revert-form";

export const metadata: Metadata = { title: "Pausen bestätigen" };

export default async function PausenPage() {
  await requireAdmin();

  const [employees, runs] = await Promise.all([
    prisma.user.findMany({
      orderBy: [{ active: "desc" }, { name: "asc" }],
      select: { id: true, name: true, active: true },
    }),
    getRecentNoBreakRuns(15),
  ]);

  const todayKey = berlinDayKey(new Date());
  const defaultTo = addDaysToKey(todayKey, -1);
  // First day of the previous month.
  const [y, m] = todayKey.split("-").map(Number) as [number, number];
  const prev = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  const defaultFrom = `${prev.y}-${String(prev.m).padStart(2, "0")}-01`;

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-medium tracking-tight text-ink">Alle Zeiten</h1>
        <SectionTabs tabs={TIMES_TABS} active="/admin/pausen" />
        <p className="text-sm text-muted">
          „Keine Pause“ für zurückliegende Schichten gesammelt bestätigen, mit Vorschau und Begründung.
        </p>
      </header>

      <div className="rounded-xl border border-teal/20 bg-surface px-4 py-3 text-sm text-ink">
        <p className="font-medium">Wie diese Sammelbestätigung arbeitet</p>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted">
          <li>
            Die Pausenautomatik zieht bei Schichten über 6 Std. mit zu wenig erfasster Pause Minuten ab. Hier
            bestätigen Sie für <strong>eine Person</strong>, dass an den gewählten Tagen <strong>keine Pause</strong>{" "}
            gemacht wurde; der Abzug entfällt dann.
          </li>
          <li>
            Jede bestätigte Schicht erhält dieselbe Kennzeichnung wie im Einzeleditor. Die Einträge werden{" "}
            <strong>nie überschrieben</strong>, sondern als neue Version mit Ihrer Kennung und dem Grund gespeichert.
          </li>
          <li>
            Übersprungen werden Schichten in <strong>abgeschlossenen Monaten</strong>, noch offene Schichten und
            bereits bestätigte Schichten. Der Vorgang lässt sich unten als Ganzes zurücknehmen.
          </li>
        </ul>
      </div>

      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <p className="font-medium">Hinweis zu §4 ArbZG</p>
        <ul className="mt-1.5 list-disc space-y-1 pl-5">
          <li>
            Ein Arbeitstag über 6 Std. erfordert 30 Min. Pause, über 9 Std. sind es 45 Min. Verantwortlich dafür ist
            der Arbeitgeber.
          </li>
          <li>
            Wurde eine Pause gemacht, tragen Sie stattdessen die Pause ein (
            <Link href="/admin/zeiten" className="underline">
              Monatsnachweise
            </Link>
            ).
          </li>
          <li>Jede bestätigte Schicht über 6 Std. wird danach als Verstoß gegen §4 ArbZG angezeigt.</li>
        </ul>
      </div>

      <PauseForm employees={employees} defaultFrom={defaultFrom} defaultTo={defaultTo} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Letzte Sammelbestätigungen</CardTitle>
        </CardHeader>
        <CardContent>
          {runs.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">Bisher wurde keine Sammelbestätigung durchgeführt.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-black/10 text-left text-xs text-muted">
                    <th className="py-2 pr-3 font-medium">Wann</th>
                    <th className="py-2 pr-3 font-medium">Person</th>
                    <th className="py-2 pr-3 font-medium">Zeitraum</th>
                    <th className="py-2 pr-3 text-right font-medium">Schichten</th>
                    <th className="py-2 pr-3 text-right font-medium">Min.</th>
                    <th className="py-2 pr-3 font-medium">Grund</th>
                    <th className="py-2 pr-3 font-medium">Von</th>
                    <th className="py-2 font-medium">Rücknahme</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id} className="border-b border-black/5 align-top">
                      <td className="py-2 pr-3 whitespace-nowrap">{formatDayKey(berlinDayKey(r.createdAt))}</td>
                      <td className="py-2 pr-3">{r.userName}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {formatDayKey(r.fromKey)} – {formatDayKey(r.toKey)}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{r.shifts}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{r.minutes}</td>
                      <td className="py-2 pr-3 text-muted">{r.reason || "—"}</td>
                      <td className="py-2 pr-3 text-muted">{r.actorName}</td>
                      <td className="py-2">
                        {r.reverted ? (
                          <Badge tone="neutral">zurückgenommen</Badge>
                        ) : (
                          <RevertNoBreakForm runId={r.id} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
