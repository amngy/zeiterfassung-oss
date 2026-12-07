import type { Metadata } from "next";
import { headers } from "next/headers";
import { SectionTabs, SETTINGS_TABS } from "@/components/layout/section-tabs";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { prisma } from "@/lib/db";
import { getAppSettings } from "@/lib/settings";
import { requireAdmin } from "@/lib/session";
import { ssoConfig, ssoEnabled } from "@/lib/sso";
import { ssoStatus } from "@/lib/sso-config";
import { SsoPolicyForm } from "../einstellungen/settings-forms";
import { CopyButton } from "./copy-button";

export const metadata: Metadata = { title: "Anmeldung" };

/** Origin the browser used for this request, for display only. */
async function requestOrigin(): Promise<string | null> {
  const h = await headers();
  const host = h.get("x-forwarded-host")?.split(",")[0]?.trim() || h.get("host");
  if (!host) return null;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() || (local ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function AdminSignInPage() {
  await requireAdmin();
  const status = ssoStatus(process.env, ssoConfig);
  const [s, linked, seen] = await Promise.all([
    getAppSettings(),
    prisma.account.groupBy({ by: ["provider"], _count: { _all: true } }),
    requestOrigin(),
  ]);
  const linkedCount = (id: string) => linked.find((l) => l.provider === id)?._count._all ?? 0;
  const mismatch = status.authUrl.origin !== null && seen !== null && seen !== status.authUrl.origin;

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-medium tracking-tight text-ink">Einstellungen</h1>
        <SectionTabs tabs={SETTINGS_TABS} active="/admin/anmeldung" />
        <p className="text-sm text-muted">
          Hier sehen Sie, wie die Anmeldung eingerichtet ist. Single Sign-on wird über Umgebungsvariablen
          konfiguriert und nicht in der Anwendung geändert.
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Single Sign-on</CardTitle>
          <CardDescription>
            Die Rückruf-URL tragen Sie beim Anbieter ein. Geheime Werte werden hier nie angezeigt.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {status.providers.map((p) => (
            <section key={p.id} aria-label={p.name} className="space-y-2 border-b border-black/[0.06] pb-5 last:border-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-medium text-ink">{p.name}</h2>
                <Badge tone={p.active ? "lime" : "neutral"}>{p.active ? "aktiv" : "nicht eingerichtet"}</Badge>
                {p.active && (
                  <span className="text-xs text-muted">
                    {linkedCount(p.id) === 1 ? "1 verknüpftes Konto" : `${linkedCount(p.id)} verknüpfte Konten`}
                  </span>
                )}
              </div>
              {p.details.map((d) => (
                <p key={d.label} className="text-sm text-muted">
                  {d.label}: <span className="font-medium text-ink">{d.value}</span>
                </p>
              ))}
              {p.callbackUrl ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted">Rückruf-URL:</span>
                  <code className="break-all rounded bg-surface px-1.5 py-0.5 text-xs">{p.callbackUrl}</code>
                  <CopyButton value={p.callbackUrl} label={`Rückruf-URL von ${p.name} kopieren`} />
                </div>
              ) : (
                <p className="text-sm text-muted">Die Rückruf-URL steht erst mit gültiger AUTH_URL fest.</p>
              )}
              {!p.active && (
                <p className="text-xs text-muted">
                  Einzurichten mit den Variablen {p.variables.map((v, i) => (
                    <span key={v}>
                      {i > 0 && ", "}
                      <code>{v}</code>
                    </span>
                  ))}
                  . Siehe README, Abschnitt „Single sign-on“.
                </p>
              )}
            </section>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Adresse und Sitzung</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>
            <span className="text-muted">AUTH_URL: </span>
            {status.authUrl.state === "set" ? (
              <span className="font-medium text-ink">{status.authUrl.origin}</span>
            ) : (
              <Badge tone="warning">{status.authUrl.state === "invalid" ? "ungültig" : "fehlt"}</Badge>
            )}
          </p>
          {mismatch && (
            <p className="rounded-lg bg-amber-100 px-3 py-2 font-medium text-amber-800">
              Die Seite wird unter einer anderen Adresse aufgerufen als AUTH_URL. Anmeldung per SSO und Links in
              E-Mails nutzen AUTH_URL.
            </p>
          )}
          <p>
            <span className="text-muted">AUTH_TRUST_HOST: </span>
            <span className="font-medium text-ink">{status.trustHost ? "gesetzt" : "nicht gesetzt"}</span>
          </p>
          <p>
            <span className="text-muted">Dauer einer SSO-Sitzung (AUTH_SSO_SESSION_HOURS): </span>
            <span className="font-medium text-ink">{String(status.sessionHours).replace(".", ",")} Stunden</span>
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Passwort-Login</CardTitle>
          <CardDescription>
            {ssoEnabled
              ? "Das Passwort bleibt als Notzugang bestehen."
              : "Diese Einstellung gilt erst, wenn ein Single-Sign-on-Anbieter eingerichtet ist."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {ssoEnabled ? (
            <SsoPolicyForm s={s} />
          ) : (
            <p className="text-sm text-muted">Single Sign-on ist nicht eingerichtet, alle melden sich mit Passwort an.</p>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted">Änderungen an der Anmeldung erfolgen über Umgebungsvariablen und einen Neustart.</p>
    </div>
  );
}
