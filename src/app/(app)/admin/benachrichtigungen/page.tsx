import type { Metadata } from "next";
import { requireAdmin } from "@/lib/session";
import { getAppSettings } from "@/lib/settings";
import { cronLastRun, cronStale } from "@/lib/notify/cron";
import { cronConfigured, mailOn } from "@/lib/notify/mail-env";
import { berlinDayKey, formatClock, formatDayKey } from "@/lib/time";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionTabs, SETTINGS_TABS } from "@/components/layout/section-tabs";
import { NotificationPolicyForm } from "../einstellungen/settings-forms";

export const metadata: Metadata = { title: "Benachrichtigungen" };

export default async function AdminNotificationsPage() {
  await requireAdmin();
  const [settings, lastRun] = await Promise.all([getAppSettings(), cronLastRun()]);
  const configured = cronConfigured();
  const stale = cronStale(lastRun);

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-medium tracking-tight text-ink">Einstellungen</h1>
        <SectionTabs tabs={SETTINGS_TABS} active="/admin/benachrichtigungen" />
        <p className="max-w-2xl text-sm text-muted">
          Meldungen in der App und per E-Mail. Wer welche Meldungen erhält, stellt jede Person unter Mein Konto selbst
          ein.
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            Erinnerungen und Zusammenfassung
            {configured ? <Badge tone="lime">Zeitplan eingerichtet</Badge> : <Badge tone="neutral">Zeitplan fehlt</Badge>}
          </CardTitle>
          <CardDescription>
            {configured
              ? "Erinnerungen und die tägliche Zusammenfassung entstehen, wenn der Zeitplan den Dienst aufruft."
              : "Erinnerungen und die tägliche Zusammenfassung sind aus, bis ein Zeitplan den Dienst regelmäßig aufruft (README, Abschnitt Benachrichtigungen). Meldungen in der App und sofortige E-Mails funktionieren auch ohne."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-ink" data-testid="cron-last-run">
            Zeitplan zuletzt gelaufen:{" "}
            {lastRun ? (
              <>
                {formatDayKey(berlinDayKey(lastRun))}, {formatClock(lastRun)} Uhr
                {configured && stale && <span className="ml-2 text-danger">länger als eine Stunde her</span>}
              </>
            ) : (
              "noch nie"
            )}
          </p>
          {!(await mailOn()) && (
            <p className="text-sm text-muted">E-Mail ist auf diesem Server nicht eingerichtet; es gibt nur Meldungen in der App.</p>
          )}
          <NotificationPolicyForm s={settings} />
        </CardContent>
      </Card>
    </div>
  );
}
