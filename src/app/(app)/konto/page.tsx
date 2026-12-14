import type { Metadata } from "next";
import Link from "next/link";
import { Bell, CalendarDays, KeyRound, ShieldCheck } from "lucide-react";
import { requireUser } from "@/lib/session";
import { hasFeedToken } from "@/lib/access-tokens";
import { getAppSettings } from "@/lib/settings";
import { getTwoFactorStatus } from "@/lib/two-factor";
import { listSsoAccounts } from "@/lib/sso-accounts";
import { enabledProviders, providerLabel } from "@/lib/sso";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ChangePasswordForm } from "./account-form";
import { startSsoLinkAction, unlinkOwnSsoAction } from "./actions";
import { CalendarFeedForm } from "./calendar-feed-form";
import { DefaultSubstituteForm } from "./default-substitute-form";
import { AutoReplyCard } from "./autoreply-card";
import { autoReplyCardProps } from "./autoreply-view";
import { autoReplyPreview } from "@/lib/autoreply/queries";
import { defaultSubstituteOf, eligibleSubstitutes, substituteModeFor } from "@/lib/substitutes";

export const metadata: Metadata = { title: "Mein Konto" };

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ linked?: string }> }) {
  const { linked } = await searchParams;
  const user = await requireUser();
  const [twoFactor, hasFeed, settings, ssoAccounts, substituteMode, substitutes, defaultSubstituteId, autoReply] = await Promise.all([
    getTwoFactorStatus(user.id),
    hasFeedToken(user.id),
    getAppSettings(),
    listSsoAccounts(user.id),
    substituteModeFor(user.id, "VACATION"),
    eligibleSubstitutes(user.id),
    defaultSubstituteOf(user.id),
    autoReplyPreview(user.id),
  ]);
  const showSso = enabledProviders.length > 0 || ssoAccounts.length > 0;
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

      {substituteMode !== "off" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Standard-Vertretung</CardTitle>
          </CardHeader>
          <CardContent>
            <DefaultSubstituteForm substitutes={substitutes} defaultSubstituteId={defaultSubstituteId} />
          </CardContent>
        </Card>
      )}

      {autoReply.provider.configured && <AutoReplyCard {...autoReplyCardProps(autoReply)} />}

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
            <Bell className="h-4 w-4 text-teal" /> Benachrichtigungen
          </CardTitle>
          <CardDescription>Wählen Sie, worüber Sie in der App und per E-Mail informiert werden.</CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/konto/benachrichtigungen" className="text-sm font-medium text-teal underline underline-offset-2">
            Einstellen
          </Link>
        </CardContent>
      </Card>

      {showSso && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4 text-teal" /> Anmeldung mit Single Sign-on
            </CardTitle>
            <CardDescription>
              Melden Sie sich mit dem Konto Ihrer Organisation an. Die Verknüpfung wird einmalig hergestellt; danach
              zählt die Kennung des Anbieters, nicht Ihre E-Mail-Adresse. Das Passwort bleibt als Notzugang bestehen.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {linked === "1" && <p className="text-sm text-teal">Die Verknüpfung wurde hergestellt.</p>}
            {linked === "0" && (
              <p className="text-sm text-red-700">
                Die Verknüpfung war nicht möglich. Möglicherweise ist das Konto beim Anbieter bereits einem anderen
                Konto zugeordnet. Bitte wenden Sie sich an die Administration.
              </p>
            )}
            {[...new Set([...enabledProviders.map((p) => p.id), ...ssoAccounts.map((a) => a.provider)])].map((id) => {
              const account = ssoAccounts.find((a) => a.provider === id);
              const enabled = enabledProviders.some((p) => p.id === id);
              return (
                <div key={id} className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm">
                    <span className="font-medium text-ink">Anmeldung mit {providerLabel(id)}</span>{" "}
                    {account ? <Badge tone="lime">verknüpft</Badge> : <Badge tone="neutral">nicht verknüpft</Badge>}
                    {account?.email && <p className="text-xs text-muted">{account.email}</p>}
                  </div>
                  {account ? (
                    <form action={unlinkOwnSsoAction}>
                      <input type="hidden" name="provider" value={id} />
                      <Button type="submit" variant="outline" size="sm">Verknüpfung lösen</Button>
                    </form>
                  ) : (
                    enabled && (
                      <form action={startSsoLinkAction}>
                        <input type="hidden" name="provider" value={id} />
                        <Button type="submit" variant="outline" size="sm">Verknüpfen</Button>
                      </form>
                    )
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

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
