import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, ShieldCheck } from "lucide-react";
import { requireUser } from "@/lib/session";
import { hasFeedToken } from "@/lib/access-tokens";
import { getAppSettings } from "@/lib/settings";
import { getTwoFactorStatus } from "@/lib/two-factor";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ChangePasswordForm } from "./account-form";
import { CalendarFeedForm } from "./calendar-feed-form";

export const metadata: Metadata = { title: "Mein Konto" };

export default async function AccountPage() {
  const user = await requireUser();
  const [twoFactor, hasFeed, settings] = await Promise.all([
    getTwoFactorStatus(user.id),
    hasFeedToken(user.id),
    getAppSettings(),
  ]);
  // Same rule as the feed itself: admins and, if switched on, employees get the team.
  const feedScope = user.role === "ADMIN" || settings.calendarFeed.teamForEmployees ? "team" : "own";

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-medium tracking-tight text-ink">Mein Konto</h1>
        <p className="text-sm text-muted">{user.name} · {user.email}</p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Passwort ändern</CardTitle>
          <CardDescription>
            Wählen Sie ein starkes, einzigartiges Passwort. Nach der Änderung bleiben Sie angemeldet.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-teal" /> Zwei-Faktor-Anmeldung
            {twoFactor.enabled ? <Badge tone="lime">eingeschaltet</Badge> : <Badge tone="neutral">aus</Badge>}
          </CardTitle>
          <CardDescription>
            {twoFactor.required
              ? "Für Konten mit Verwaltungsrechten Pflicht: Code aus einer Authenticator-App zusätzlich zum Passwort."
              : "Zusätzlich zum Passwort ein Code aus einer Authenticator-App auf dem Handy."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/konto/zwei-faktor" className="text-sm font-medium text-teal underline underline-offset-2">
            {twoFactor.enabled ? "Verwalten" : "Einrichten"}
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarDays className="h-4 w-4 text-teal" /> Kalender abonnieren
          </CardTitle>
          <CardDescription>
            Abwesenheiten in Outlook, Google Kalender oder dem Handy-Kalender anzeigen. Der Kalender enthält{" "}
            {feedScope === "team" ? "die Abwesenheiten aller Mitarbeitenden" : "Ihre eigenen Abwesenheiten"} als
            „abwesend“ mit Name und Zeitraum. Grund, Notiz und Stunden werden nie weitergegeben.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CalendarFeedForm hasFeed={hasFeed} scope={feedScope} />
        </CardContent>
      </Card>
    </div>
  );
}
