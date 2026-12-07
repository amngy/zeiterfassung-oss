import type { Metadata } from "next";
import { SectionTabs, SETTINGS_TABS } from "@/components/layout/section-tabs";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  graphEnvSet,
  normalizePem,
  parseEnvMail,
  SECURITY_LABEL,
  summarizeSmtpUrl,
  type MailProblem,
} from "@/lib/mail/config";
import { certificateExpiry, inspectGraphCertificate } from "@/lib/mail/graph-cert";
import { getMailResolution } from "@/lib/mail/runtime";
import { openGraphSecret, openMailPassword, readStoredMailTransport } from "@/lib/mail/store";
import { isMailTestResult, MAIL_TEST_LABEL } from "@/lib/mail/test-result";
import { requireAdmin } from "@/lib/session";
import { berlinDayKey, formatClock, formatDayKey } from "@/lib/time";
import { EnvTestForm, MailForm } from "./mail-form";

export const metadata: Metadata = { title: "E-Mail" };

const PROBLEM: Record<MailProblem, string> = {
  "env-invalid":
    "Es müssen SMTP_URL und MAIL_FROM gesetzt und gültig sein, bei Microsoft 365 MAIL_GRAPH_TENANT_ID, MAIL_GRAPH_CLIENT_ID, genau eines von MAIL_GRAPH_CLIENT_SECRET und MAIL_GRAPH_CERTIFICATE sowie MAIL_FROM. Solange das nicht der Fall ist, ist der E-Mail-Versand aus. Die Einstellungen aus der Anwendung werden in diesem Fall nicht verwendet.",
  "env-both":
    "SMTP_URL und MAIL_GRAPH_* sind gleichzeitig gesetzt. Es ist nur eine Versandart möglich. Solange beide gesetzt sind, ist der E-Mail-Versand aus. Die Einstellungen aus der Anwendung werden in diesem Fall nicht verwendet.",
  "auth-url":
    "AUTH_URL fehlt oder ist ungültig. Links in E-Mails brauchen die öffentliche Adresse der Anwendung, deshalb kann der E-Mail-Versand ohne sie nicht eingeschaltet werden. Die Variable AUTH_URL wird in der Umgebung gesetzt.",
  key: "Das gespeicherte Passwort oder Geheimnis kann mit dem aktuellen Schlüssel nicht gelesen werden. Bitte neu eingeben. Der E-Mail-Versand ist bis dahin aus.",
  password:
    "Das gespeicherte Passwort oder Geheimnis kann nicht gelesen werden. Bitte neu eingeben. Der E-Mail-Versand ist bis dahin aus.",
  certificate:
    "Das Zertifikat für Microsoft 365 kann nicht verwendet werden (abgelaufen, noch nicht gültig oder passt nicht zum Schlüssel). Der E-Mail-Versand ist aus, bis ein gültiges hinterlegt ist.",
  secret: "Für Microsoft 365 ist kein Geheimnis gespeichert. Bitte eingeben. Der E-Mail-Versand ist bis dahin aus.",
  "stored-invalid": "Die gespeicherten Einstellungen sind unvollständig. Bitte erneut speichern.",
};

function when(iso: string): string {
  const d = new Date(iso);
  return `${formatDayKey(berlinDayKey(d))}, ${formatClock(d)}`;
}

/** What the page shows of a certificate PEM: never the PEM, key or SHA-256 thumbprint. */
type CertificateView = { thumbprint: string; until: string; state: "ok" | "soon" | "expired"; daysLeft: number } | { problem: string };

function describeCertificate(pem: string): CertificateView {
  const cert = inspectGraphCertificate(normalizePem(pem));
  if (!cert.ok) return { problem: cert.reason };
  const now = new Date();
  return {
    thumbprint: cert.thumbprintSha1,
    until: formatDayKey(berlinDayKey(cert.notAfter)),
    state: certificateExpiry(cert.notAfter, now),
    daysLeft: Math.max(0, Math.ceil((cert.notAfter.getTime() - now.getTime()) / 86_400_000)),
  };
}

function CertificateRows({ cert }: { cert: CertificateView }) {
  if ("problem" in cert) return null;
  return (
    <>
      <Row label="SHA-1-Fingerabdruck">
        <span className="font-mono text-xs break-all">{cert.thumbprint}</span>
      </Row>
      <Row label="Gültig bis">{cert.until}</Row>
    </>
  );
}

/** The problem with a certificate, or the warning 30 days before it expires. */
function CertificateNotice({ cert }: { cert: CertificateView }) {
  if ("problem" in cert) {
    return <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{cert.problem}</p>;
  }
  if (cert.state === "ok") return null;
  return (
    <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm font-medium text-amber-800">
      {cert.state === "expired"
        ? "Das Zertifikat ist abgelaufen. Bitte ein neues hinterlegen."
        : `Das Zertifikat läuft in ${cert.daysLeft} ${cert.daysLeft === 1 ? "Tag" : "Tagen"} ab. Bitte rechtzeitig ein neues hinterlegen.`}
    </p>
  );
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
  const sealed = stored?.transport === "graph" ? stored.secretEnc : stored?.passwordEnc;
  const opened = !sealed ? null : stored?.transport === "graph" ? openGraphSecret(sealed) : openMailPassword(sealed);
  const passwordState = !opened ? "none" : opened.ok ? "set" : "unreadable";
  const storedCertificate =
    stored?.transport === "graph" && stored.credential === "certificate" && opened?.ok ? describeCertificate(opened.value) : null;
  const lastTest =
    stored?.lastTest && isMailTestResult(stored.lastTest.result)
      ? { at: when(stored.lastTest.at), label: MAIL_TEST_LABEL[stored.lastTest.result] }
      : null;

  const graphEnv = graphEnvSet(process.env) && !process.env.SMTP_URL?.trim();
  const envMail = parseEnvMail(process.env);
  const env = summarizeSmtpUrl(process.env.SMTP_URL?.trim() ?? "");
  const from = process.env.MAIL_FROM?.trim() ?? "";
  const envSecret = process.env.MAIL_GRAPH_CLIENT_SECRET?.trim();
  const envPem = process.env.MAIL_GRAPH_CERTIFICATE?.trim();
  const envCertificate = graphEnv && envPem && !envSecret ? describeCertificate(envPem) : null;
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
                {graphEnv ? (
                  <>
                    <Row label="Versandart">Microsoft 365 (Graph)</Row>
                    <Row label="Mandant">{process.env.MAIL_GRAPH_TENANT_ID?.trim() || "nicht gesetzt"}</Row>
                    <Row label="Anwendungs-ID">{process.env.MAIL_GRAPH_CLIENT_ID?.trim() || "nicht gesetzt"}</Row>
                    <Row label="Anmeldung">
                      {envSecret && envPem
                        ? "Zertifikat und Clientschlüssel gesetzt (nur eines erlaubt)"
                        : envPem
                          ? "Zertifikat, gesetzt"
                          : envSecret
                            ? "Geheimer Clientschlüssel, gesetzt"
                            : "nicht gesetzt"}
                    </Row>
                    {envCertificate && <CertificateRows cert={envCertificate} />}
                  </>
                ) : (
                  <>
                    <Row label="Versandart">SMTP</Row>
                    <Row label="Server">{env?.host ?? "nicht gesetzt oder ungültig"}</Row>
                    <Row label="Port">{env?.port ?? "-"}</Row>
                    <Row label="Verschlüsselung">
                      {env ? (env.security === "tls" ? SECURITY_LABEL.tls : "STARTTLS, wenn der Server es anbietet") : "-"}
                    </Row>
                    <Row label="Benutzername">{env?.user ?? "-"}</Row>
                    <Row label="Passwort">{env?.passwordSet ? "gesetzt" : "nicht gesetzt"}</Row>
                  </>
                )}
                <Row label="Absender">{from || "nicht gesetzt"}</Row>
              </dl>
              {envCertificate && <CertificateNotice cert={envCertificate} />}
              {envMail.ok && <EnvTestForm />}
            </>
          ) : (
            <>
              <MailForm
                initial={{
                  transport: stored?.transport ?? "smtp",
                  enabled: stored?.enabled ?? false,
                  host: stored?.transport === "smtp" ? stored.host : "",
                  port: stored?.transport === "smtp" ? stored.port : 587,
                  security: stored?.transport === "smtp" ? stored.security : "starttls",
                  user: stored?.transport === "smtp" ? (stored.user ?? "") : "",
                  tenantId: stored?.transport === "graph" ? stored.tenantId : "",
                  clientId: stored?.transport === "graph" ? stored.clientId : "",
                  credential: stored?.transport === "graph" ? stored.credential : "certificate",
                  from: stored?.from ?? "",
                  secret: passwordState,
                  canEnable: !authUrlMissing,
                }}
              />
              {storedCertificate && (
                <>
                  <dl className="space-y-2">
                    <CertificateRows cert={storedCertificate} />
                  </dl>
                  <CertificateNotice cert={storedCertificate} />
                </>
              )}
              {lastTest && (
                <p className="text-xs text-muted">
                  Letzter Test: {lastTest.label}, {lastTest.at}
                </p>
              )}
              <p className="text-xs text-muted">
                Die Testmail geht an Ihre eigene Adresse und verwendet die Werte im Formular, ohne sie zu
                speichern. Passwort und Geheimnis werden verschlüsselt gespeichert und nie wieder angezeigt.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
