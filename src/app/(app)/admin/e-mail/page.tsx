import type { Metadata } from "next";
import { SectionTabs, SETTINGS_TABS } from "@/components/layout/section-tabs";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SECURITY_LABEL, summarizeSmtpUrl, type MailProblem } from "@/lib/mail/config";
import { getMailResolution } from "@/lib/mail/runtime";
import { openMailPassword, readStoredMailTransport } from "@/lib/mail/store";
import { isMailTestResult, MAIL_TEST_LABEL } from "@/lib/mail/test-result";
import { requireAdmin } from "@/lib/session";
import { berlinDayKey, formatClock, formatDayKey } from "@/lib/time";
import { EnvTestForm, MailForm } from "./mail-form";

export const metadata: Metadata = { title: "E-Mail" };

const PROBLEM: Record<MailProblem, string> = {
  "env-invalid":
    "SMTP_URL und MAIL_FROM müssen beide gesetzt und gültig sein. Solange das nicht der Fall ist, ist der E-Mail-Versand aus. Die Einstellungen aus der Anwendung werden in diesem Fall nicht verwendet.",
  "auth-url":
    "AUTH_URL fehlt oder ist ungültig. Links in E-Mails brauchen die öffentliche Adresse der Anwendung, deshalb kann der E-Mail-Versand ohne sie nicht eingeschaltet werden. Die Variable AUTH_URL wird in der Umgebung gesetzt.",
  key: "Das gespeicherte Passwort kann mit dem aktuellen Schlüssel nicht gelesen werden. Bitte neu eingeben. Der E-Mail-Versand ist bis dahin aus.",
  password:
    "Das gespeicherte Passwort kann nicht gelesen werden. Bitte neu eingeben. Der E-Mail-Versand ist bis dahin aus.",
  "stored-invalid": "Die gespeicherten Einstellungen sind unvollständig. Bitte erneut speichern.",
};

function when(iso: string): string {
  const d = new Date(iso);
  return `${formatDayKey(berlinDayKey(d))}, ${formatClock(d)}`;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[10rem_1fr]">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-sm font-medium text-ink">{children}</dd>
    </div>
  );
}

export default async function AdminMailPage() {
  await requireAdmin();
  const resolution = await getMailResolution();
  const envMode = resolution.mode === "env";
  const stored = envMode ? null : await readStoredMailTransport();

  // What the form gets: the settings without the password. Never the ciphertext.
  const passwordState = !stored?.passwordEnc ? "none" : openMailPassword(stored.passwordEnc).ok ? "set" : "unreadable";
  const lastTest =
    stored?.lastTest && isMailTestResult(stored.lastTest.result)
      ? { at: when(stored.lastTest.at), label: MAIL_TEST_LABEL[stored.lastTest.result] }
      : null;

  const env = summarizeSmtpUrl(process.env.SMTP_URL?.trim() ?? "");
  const from = process.env.MAIL_FROM?.trim() ?? "";
  const authUrlMissing = resolution.appOrigin === null;

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-medium tracking-tight text-ink">Einstellungen</h1>
        <SectionTabs tabs={SETTINGS_TABS} active="/admin/e-mail" />
        <p className="text-sm text-muted">
          Mit E-Mail können Beschäftigte ihr Passwort selbst zurücksetzen, neue Konten per Einladung starten und
          über genehmigte oder abgelehnte Anträge benachrichtigt werden. Ohne E-Mail bleibt alles wie bisher.
        </p>
      </header>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base">E-Mail-Versand</CardTitle>
            {envMode ? (
              <Badge tone="teal">Durch Umgebungsvariablen festgelegt</Badge>
            ) : resolution.mode === "app" ? (
              <Badge tone={resolution.config ? "lime" : "warning"}>In der Anwendung eingerichtet</Badge>
            ) : (
              <Badge>Aus</Badge>
            )}
            {resolution.config && <Badge tone="lime">aktiv</Badge>}
          </div>
          {envMode && (
            <CardDescription>
              Diese Werte kommen aus den Umgebungsvariablen und haben Vorrang. Zum Ändern dort anpassen.
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {resolution.problem && (
            <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
              {PROBLEM[resolution.problem]}
            </p>
          )}
          {!resolution.problem && authUrlMissing && (
            <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
              {PROBLEM["auth-url"]}
            </p>
          )}

          {envMode ? (
            <>
              <dl className="space-y-2">
                <Row label="Server">{env?.host ?? "nicht gesetzt oder ungültig"}</Row>
                <Row label="Port">{env?.port ?? "-"}</Row>
                <Row label="Verschlüsselung">
                  {env ? (env.security === "tls" ? SECURITY_LABEL.tls : "STARTTLS, wenn der Server es anbietet") : "-"}
                </Row>
                <Row label="Benutzername">{env?.user ?? "-"}</Row>
                <Row label="Passwort">{env?.passwordSet ? "gesetzt" : "nicht gesetzt"}</Row>
                <Row label="Absender">{from || "nicht gesetzt"}</Row>
              </dl>
              {env && from && <EnvTestForm />}
            </>
          ) : (
            <>
              <MailForm
                initial={{
                  enabled: stored?.enabled ?? false,
                  host: stored?.host ?? "",
                  port: stored?.port ?? 587,
                  security: stored?.security ?? "starttls",
                  user: stored?.user ?? "",
                  from: stored?.from ?? "",
                  password: passwordState,
                  canEnable: !authUrlMissing,
                }}
              />
              {lastTest && (
                <p className="text-xs text-muted">
                  Letzter Test: {lastTest.label}, {lastTest.at}
                </p>
              )}
              <p className="text-xs text-muted">
                Die Testmail geht an Ihre eigene Adresse und verwendet die Werte im Formular, ohne sie zu
                speichern. Das Passwort wird verschlüsselt gespeichert und nie wieder angezeigt.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
