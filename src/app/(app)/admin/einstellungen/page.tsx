import type { Metadata } from "next";
import { requireAdmin } from "@/lib/session";
import { enabledProviders, ssoEnabled } from "@/lib/sso";
import { prisma } from "@/lib/db";
import {
  getAppSettings,
  getRatingVersions,
  type BreakPolicy,
  type MinorRuleProfile,
  type RuleProfile,
} from "@/lib/settings";
import { berlinDayKey } from "@/lib/time";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionTabs, SETTINGS_TABS } from "@/components/layout/section-tabs";
import {
  GeneralForm,
  RuleProfileForm,
  BreakPolicyForm,
  CorrectionPolicyForm,
  PunchPolicyForm,
  OvertimeLimitsForm,
  CalendarFeedForm,
  SsoPolicyForm,
  type VersionRow,
} from "./settings-forms";

export const metadata: Metadata = { title: "Einstellungen" };

const de = (n: number) => String(n).replace(".", ",");

function ruleSummary(p: RuleProfile | MinorRuleProfile): string {
  const week = "maxHoursPerWeek" in p ? `, max. ${de(p.maxHoursPerWeek)} h/Woche` : "";
  return `max. ${de(p.maxHoursPerDay)} h/Tag${week}, Pause ${p.break1Minutes} min ab ${de(p.break1AfterHours)} h / ${p.break2Minutes} min ab ${de(p.break2AfterHours)} h, Ruhe ${de(p.minRestHours)} h`;
}

function breakSummary(b: BreakPolicy): string {
  return b.enabled
    ? `an, feste Pause ${b.fixedMinutes || "gesetzlich"}${b.fixedMinutes ? " min" : ""}, nie beendete Pause ${b.unfinishedBreakMinutes} min`
    : "aus";
}

export default async function AdminSettingsPage() {
  await requireAdmin();
  const todayKey = berlinDayKey(new Date());
  const [y, m, d] = todayKey.split("-").map(Number) as [number, number, number];
  const [s, versions, minors] = await Promise.all([
    getAppSettings(),
    getRatingVersions(),
    // Anyone under 18 on file? Only then is the JArbSchG profile worth showing.
    prisma.user.count({ where: { active: true, birthDate: { gt: new Date(Date.UTC(y - 18, m - 1, d)) } } }),
  ]);
  const rows = <T,>(list: { effectiveFrom: string; value: T }[], label: (v: T) => string): VersionRow[] =>
    list.map((v) => ({ effectiveFrom: v.effectiveFrom, label: label(v.value), planned: v.effectiveFrom > todayKey }));

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-medium tracking-tight text-ink">Einstellungen</h1>
        <SectionTabs tabs={SETTINGS_TABS} active="/admin/einstellungen" />
      </header>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Allgemein</CardTitle>
        </CardHeader>
        <CardContent>
          <GeneralForm s={s} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Arbeitszeitregeln (ArbZG)</CardTitle>
          <CardDescription>
            Schwellen für die Arbeitszeithinweise und die Pausenautomatik. Eine Änderung gilt ab dem gewählten
            Tag; bereits erfasste Tage davor werden nicht neu bewertet.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <RuleProfileForm p={s.ruleProfile} todayKey={todayKey} versions={rows(versions.ruleProfile, ruleSummary)} />
        </CardContent>
      </Card>

      {minors > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Arbeitszeitregeln für Minderjährige (JArbSchG)</CardTitle>
            <CardDescription>Gilt automatisch bis zum 18. Geburtstag.</CardDescription>
          </CardHeader>
          <CardContent>
            <RuleProfileForm
              p={s.minorRuleProfile}
              minor
              todayKey={todayKey}
              versions={rows(versions.minorRuleProfile, ruleSummary)}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Pausenautomatik</CardTitle>
          <CardDescription>
            Setzt eine Pause an, wenn keine oder zu wenig erfasst wurde. Die Stempelzeiten bleiben
            unverändert, der Tag erhält einen Hinweis. Ohne Automatik zählt nicht gearbeitete Zeit
            als Arbeitszeit.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BreakPolicyForm b={s.breakPolicy} todayKey={todayKey} versions={rows(versions.breakPolicy, breakSummary)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Korrekturen</CardTitle>
        </CardHeader>
        <CardContent>
          <CorrectionPolicyForm s={s} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Stempeln</CardTitle>
        </CardHeader>
        <CardContent>
          <PunchPolicyForm s={s} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Arbeitszeitkonto: Grenzen</CardTitle>
          <CardDescription>Ab wann ein Konto markiert wird. Gebucht wird nur von Hand.</CardDescription>
        </CardHeader>
        <CardContent>
          <OvertimeLimitsForm s={s} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Kalender-Abo und Schnittstelle</CardTitle>
          <CardDescription>
            Der Kalender zeigt genehmigte Abwesenheiten ganzer Tage als „abwesend“, ohne Art, Notiz und
            Stunden. Administrierende erhalten immer den Team-Kalender.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CalendarFeedForm s={s} />
        </CardContent>
      </Card>

      {ssoEnabled && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Anmeldung</CardTitle>
            <CardDescription>
              Single Sign-on ist eingerichtet ({enabledProviders.map((p) => p.label).join(", ")}). Das Passwort
              bleibt als Notzugang bestehen.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SsoPolicyForm s={s} />
          </CardContent>
        </Card>
      )}

      <p className="text-xs text-muted">
        Alle Schwellen sind technische Voreinstellungen und ersetzen keine Rechtsberatung.
      </p>
    </div>
  );
}
