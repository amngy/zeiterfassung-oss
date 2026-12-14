import type { Metadata } from "next";
import { SectionTabs, SETTINGS_TABS } from "@/components/layout/section-tabs";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AutoReplyProblem } from "@/lib/autoreply/config";
import { autoReplyOverview } from "@/lib/autoreply/queries";
import { templateText } from "@/lib/autoreply/templates";
import { CONNECTION_TEST_LABEL, type ConnectionTestResult } from "@/lib/autoreply/test-result";
import { requireAdmin } from "@/lib/session";
import { berlinDayKey, formatClock, formatDayKey } from "@/lib/time";
import { ENV_NAMES, PROBLEM_TEXT, README_CRON, STATE_LABEL } from "@/lib/autoreply/labels";
import { ConnectionForm, EnvConnectionTest } from "./connection-form";
import { PolicyForm } from "./policy-form";
import { MailboxOverrideForm, SyncNowForm } from "./status-forms";

export const metadata: Metadata = { title: "Abwesenheitsnotiz" };

const PROVIDER_NAME = { graph: "Microsoft 365 (Graph)", google: "Google Workspace", fake: "Testanbieter (nur für Tests)" } as const;

export default async function AdminAutoReplyPage() {
  await requireAdmin();
  const overview = await autoReplyOverview();
  const { connection, policy, rows, cron } = overview;
  const envMode = connection.mode === "env";
  const envNames = ENV_NAMES.filter((n) => process.env[n]?.trim());
  const stored = connection.stored;

  const badge = connection.problem ? (
    <Badge tone="danger">Problem</Badge>
  ) : envMode ? (
    <Badge tone="teal">Durch Umgebungsvariablen festgelegt</Badge>
  ) : connection.activeKind ? (
    <Badge tone="lime">In der Anwendung eingerichtet</Badge>
  ) : (
    <Badge>Aus</Badge>
  );

  // The eight texts in force, for the form.
  const texts = {
    vacation: {
      de: { internal: templateText(policy.templates, "vacation", "de", "internal"), external: templateText(policy.templates, "vacation", "de", "external") },
      en: { internal: templateText(policy.templates, "vacation", "en", "internal"), external: templateText(policy.templates, "vacation", "en", "external") },
    },
    neutral: {
      de: { internal: templateText(policy.templates, "neutral", "de", "internal"), external: templateText(policy.templates, "neutral", "de", "external") },
      en: { internal: templateText(policy.templates, "neutral", "en", "internal"), external: templateText(policy.templates, "neutral", "en", "external") },
    },
  } as const;

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-medium tracking-tight text-ink">Einstellungen</h1>
        <SectionTabs tabs={SETTINGS_TABS} active="/admin/abwesenheitsnotiz" />
        <p className="text-sm text-muted">
          Die Abwesenheitsnotiz schreibt bei genehmigter Abwesenheit eine Antwort in das Postfach der Mitarbeitenden,
          auf Wunsch mit Weiterleitung an die Vertretung. Die Anwendung schaltet beides selbst ein und wieder aus.
        </p>
      </header>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base">Verbindung zum Postfach</CardTitle>
            {badge}
            {connection.activeKind && <Badge tone="lime">aktiv</Badge>}
          </div>
          <CardDescription>
            Die Verbindung braucht ein Konto beim Mailanbieter. Abwesenheiten schalten nur mit einer aktiven Verbindung
            etwas.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {connection.problem && (
            <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
              {PROBLEM_TEXT[connection.problem as AutoReplyProblem] ?? "Die Abwesenheitsnotiz ist aus."}
            </p>
          )}
          {envMode ? (
            <>
              <dl className="space-y-2 text-sm">
                <div className="grid gap-1 sm:grid-cols-[10rem_1fr]">
                  <dt className="text-muted">Anbieter</dt>
                  <dd className="font-medium text-ink">{connection.activeKind ? PROVIDER_NAME[connection.activeKind] : "nicht wirksam"}</dd>
                </div>
                <div className="grid gap-1 sm:grid-cols-[10rem_1fr]">
                  <dt className="text-muted">Gesetzte Variablen</dt>
                  <dd className="font-mono text-xs text-ink">{envNames.length ? envNames.join(", ") : "keine"}</dd>
                </div>
              </dl>
              {connection.graphFromMail && (
                <p className="text-xs text-muted">
                  Die Microsoft-365-Zugangsdaten kommen aus den Einstellungen des E-Mail-Versands (MAIL_GRAPH_*).
                </p>
              )}
              <p className="text-xs text-muted">Die Einstellungen sind durch die Umgebung festgelegt und hier nicht änderbar.</p>
              <EnvConnectionTest />
            </>
          ) : (
            <>
              <ConnectionForm
                initial={{
                  provider: stored?.provider ?? "graph",
                  on: stored?.enabled ?? false,
                  tenantId: stored?.tenantId ?? "",
                  clientId: stored?.clientId ?? "",
                  credential: stored?.credential ?? "certificate",
                  secretSet: stored?.secretSet ?? false,
                  clientEmail: stored?.clientEmail ?? "",
                }}
              />
              {stored?.lastTest && (
                <p className="text-xs text-muted">
                  Letzter Test: {Object.hasOwn(CONNECTION_TEST_LABEL, stored.lastTest.result) ? CONNECTION_TEST_LABEL[stored.lastTest.result as ConnectionTestResult] : "unbekannt"},{" "}
                  {formatDayKey(berlinDayKey(new Date(stored.lastTest.at)))}, {formatClock(new Date(stored.lastTest.at))}
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <PolicyForm
        initial={{
          mode: policy.mode,
          types: policy.types,
          vacationWording: policy.vacationWording,
          maxExternalAudience: policy.maxExternalAudience,
          lookAheadDays: policy.lookAheadDays,
          defaultLanguage: policy.defaultLanguage,
          forwardingAllowed: policy.forwardingAllowed,
          allowedForwardDomains: policy.allowedForwardDomains,
          texts,
        }}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Stand je Mitarbeitende</CardTitle>
          <CardDescription>
            Wer eine Notiz eingeschaltet hat oder einen Stand hat. Der Text ist hier nicht zu sehen; Inhalte und Art
            der Abwesenheit bleiben im Postfach und in der Anwendung.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {cron.stale && (connection.activeKind !== null || rows.length > 0) && (
            <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm font-medium text-amber-800">
              Der Zeitplan-Job läuft nicht; Weiterleitungen werden nicht rechtzeitig entfernt. Siehe {README_CRON}.
            </p>
          )}
          {cron.lastRun && (
            <p className="text-xs text-muted">
              Letzter Lauf des Zeitplan-Jobs: {formatDayKey(berlinDayKey(cron.lastRun))}, {formatClock(cron.lastRun)}
            </p>
          )}

          {rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">Noch niemand hat eine Abwesenheitsnotiz eingeschaltet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem] text-left text-sm">
                <thead className="text-xs text-muted">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Name</th>
                    <th className="py-2 pr-3 font-medium">Nächster Block</th>
                    <th className="py-2 pr-3 font-medium">Zustand</th>
                    <th className="py-2 pr-3 font-medium">Weiterleitung</th>
                    <th className="py-2 pr-3 font-medium">Postfach</th>
                    <th className="py-2 font-medium">Aktion</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {rows.map((r) => (
                    <tr key={r.userId} className="align-top">
                      <td className="py-2.5 pr-3">
                        <span className="font-medium text-ink">{r.name}</span>
                        {!r.enabled && <span className="block text-xs text-muted">Notiz ausgeschaltet</span>}
                      </td>
                      <td className="py-2.5 pr-3 text-ink">
                        {r.block ? (
                          <>
                            {formatDayKey(r.block.fromKey)} – {formatDayKey(r.block.toKey)}
                            <span className="block text-xs text-muted">zurück am {formatDayKey(r.block.returnDayKey)}</span>
                          </>
                        ) : (
                          <span className="text-muted">–</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className={r.state === "ERROR" || r.state === "MANUAL" ? "font-medium text-danger" : "text-ink"}>
                          {STATE_LABEL[r.state]}
                        </span>
                        {r.state === "ERROR" && r.lastErrorCode && (
                          <span className="block text-xs text-muted">Fehlercode {r.lastErrorCode}, Versuche {r.attempts}</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-ink">
                        {r.forwardTo ? `an ${r.forwardTo}` : r.forwardRequested ? "vorgesehen" : "–"}
                      </td>
                      <td className="py-2.5 pr-3">
                        <MailboxOverrideForm key={r.mailboxOverride ?? ""} userId={r.userId} mailbox={r.mailboxOverride} />
                      </td>
                      <td className="py-2.5">
                        <SyncNowForm userId={r.userId} />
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
