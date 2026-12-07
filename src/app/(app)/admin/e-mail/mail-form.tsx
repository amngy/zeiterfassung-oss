"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { SECURITY_LABEL, SMTP_PORTS, type GraphCredentialType, type SmtpSecurity } from "@/lib/mail/config";
import { Banner } from "../einstellungen/settings-forms";
import {
  removeMailPasswordAction,
  saveMailSettingsAction,
  testMailSettingsAction,
  type MailFormState,
} from "./actions";

export interface MailFormInitial {
  transport: "smtp" | "graph";
  enabled: boolean;
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string;
  tenantId: string;
  clientId: string;
  credential: GraphCredentialType;
  from: string;
  /** Never the password or Graph secret itself, only whether one is stored (for `transport`) and readable. */
  secret: "none" | "set" | "unreadable";
  /** AUTH_URL is valid, so mail can be switched on. */
  canEnable: boolean;
}

const SECURITY_ORDER: SmtpSecurity[] = ["starttls", "tls", "none"];
const CREDENTIAL_LABEL: Record<GraphCredentialType, string> = {
  certificate: "Zertifikat (empfohlen)",
  secret: "Geheimer Clientschlüssel",
};

const DEFAULT_PORT: Record<SmtpSecurity, number> = { starttls: 587, tls: 465, none: 25 };

export function MailForm({ initial }: { initial: MailFormInitial }) {
  // The password and secret fields are emptied once they have been saved or removed.
  const [password, setPassword] = useState("");
  const [secret, setSecret] = useState("");
  const clearing =
    (action: (prev: MailFormState | undefined, formData: FormData) => Promise<MailFormState>) =>
    async (prev: MailFormState, formData: FormData) => {
      const result = await action(prev, formData);
      if (result.ok) {
        setPassword("");
        setSecret("");
      }
      return result;
    };
  const [saved, saveAction, savePending] = useActionState<MailFormState, FormData>(clearing(saveMailSettingsAction), {});
  const [tested, testAction, testPending] = useActionState<MailFormState, FormData>(testMailSettingsAction, {});
  const [removed, removeAction, removePending] = useActionState<MailFormState, FormData>(
    clearing(removeMailPasswordAction),
    {},
  );
  // Only the outcome of the button pressed last is shown.
  const [last, setLast] = useState<"save" | "test" | "remove">("save");
  const busy = savePending || testPending || removePending;

  // Controlled, because React resets an uncontrolled form after every action,
  // which would wipe what was typed when only a test mail was sent.
  const [transport, setTransport] = useState(initial.transport);
  const [enabled, setEnabled] = useState(initial.enabled && initial.canEnable);
  const [host, setHost] = useState(initial.host);
  const [port, setPort] = useState(String(initial.port));
  const [security, setSecurity] = useState<SmtpSecurity>(initial.security);
  const [user, setUser] = useState(initial.user);
  const [tenantId, setTenantId] = useState(initial.tenantId);
  const [clientId, setClientId] = useState(initial.clientId);
  const [credential, setCredential] = useState(initial.credential);
  const [from, setFrom] = useState(initial.from);
  // The stored secret belongs to one kind; the other kind starts without one.
  const smtpSecret = initial.transport === "smtp" ? initial.secret : "none";
  const graphSecret = initial.transport === "graph" ? initial.secret : "none";

  function chooseSecurity(next: SmtpSecurity) {
    // Follow the usual port, but never overwrite a port chosen on purpose.
    if (port === String(DEFAULT_PORT[security])) setPort(String(DEFAULT_PORT[next]));
    setSecurity(next);
  }

  return (
    <form action={saveAction} className="space-y-4">
      <Field label="Versandart" htmlFor="m-transport" required>
        <Select id="m-transport" name="transport" value={transport} onChange={(e) => setTransport(e.target.value as "smtp" | "graph")}>
          <option value="smtp">SMTP</option>
          <option value="graph">Microsoft 365 (Graph)</option>
        </Select>
      </Field>

      <label className="flex items-center gap-2.5 text-sm">
        <input
          type="checkbox"
          name="enabled"
          checked={enabled}
          disabled={!initial.canEnable}
          onChange={(e) => setEnabled(e.target.checked)}
          className="h-4 w-4 rounded-sm border-black/20 accent-lime"
        />
        <span className="text-ink">E-Mail-Versand aktiv</span>
      </label>

      {transport === "smtp" ? (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Server" htmlFor="m-host" required className="sm:col-span-2" hint="z. B. smtp.firma.de">
              <Input id="m-host" name="host" value={host} onChange={(e) => setHost(e.target.value)} required maxLength={253} autoComplete="off" />
            </Field>
            <Field label="Port" htmlFor="m-port" required>
              <Select id="m-port" name="port" value={port} onChange={(e) => setPort(e.target.value)}>
                {SMTP_PORTS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field
            label="Verschlüsselung"
            htmlFor="m-security"
            required
            info="Ohne Verschlüsselung wird nur ein Server im internen Netz akzeptiert. Zertifikate werden immer geprüft."
          >
            <Select id="m-security" name="security" value={security} onChange={(e) => chooseSecurity(e.target.value as SmtpSecurity)}>
              {SECURITY_ORDER.map((s) => (
                <option key={s} value={s}>
                  {SECURITY_LABEL[s]}
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Benutzername" htmlFor="m-user" hint="leer: ohne Anmeldung">
              <Input id="m-user" name="user" value={user} onChange={(e) => setUser(e.target.value)} maxLength={255} autoComplete="off" />
            </Field>
            <Field
              label="Passwort"
              htmlFor="m-password"
              hint={
                smtpSecret === "set"
                  ? "gespeichert, leer lassen = unverändert (bei neuem Server neu eingeben)"
                  : smtpSecret === "unreadable"
                    ? "gespeichert, aber nicht lesbar: bitte neu eingeben"
                    : undefined
              }
            >
              <Input
                id="m-password"
                name="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                maxLength={256}
                autoComplete="new-password"
                placeholder={smtpSecret === "set" ? "••••••••" : ""}
              />
            </Field>
          </div>

          {smtpSecret !== "none" && (
            <div>
              <Button type="submit" variant="ghost" size="sm" formAction={removeAction} formNoValidate disabled={busy} onClick={() => setLast("remove")}>
                Passwort entfernen
              </Button>
            </div>
          )}
        </>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Verzeichnis-ID (Mandant)" htmlFor="m-tenant" required hint="GUID oder z. B. firma.onmicrosoft.com">
              <Input id="m-tenant" name="tenantId" value={tenantId} onChange={(e) => setTenantId(e.target.value)} required maxLength={253} autoComplete="off" spellCheck={false} />
            </Field>
            <Field label="Anwendungs-ID (Client)" htmlFor="m-client" required>
              <Input id="m-client" name="clientId" value={clientId} onChange={(e) => setClientId(e.target.value)} required maxLength={36} autoComplete="off" spellCheck={false} />
            </Field>
          </div>

          <Field label="Anmeldung" htmlFor="m-credential" required>
            <Select id="m-credential" name="credential" value={credential} onChange={(e) => setCredential(e.target.value as GraphCredentialType)}>
              {(Object.keys(CREDENTIAL_LABEL) as GraphCredentialType[]).map((c) => (
                <option key={c} value={c}>
                  {CREDENTIAL_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label={credential === "certificate" ? "Zertifikat und privater Schlüssel (PEM)" : "Geheimer Clientschlüssel"}
            htmlFor="m-secret"
            hint={
              graphSecret === "set"
                ? "gespeichert, leer lassen = unverändert (bei anderem Mandant, anderer Anwendung oder Anmeldeart neu eingeben)"
                : graphSecret === "unreadable"
                  ? "gespeichert, aber nicht lesbar: bitte neu eingeben"
                  : credential === "certificate"
                    ? "Schlüssel ohne Passwort und Zertifikat, beides im PEM-Format"
                    : undefined
            }
          >
            {credential === "certificate" ? (
              <Textarea
                id="m-secret"
                name="secret"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                rows={6}
                maxLength={16000}
                autoComplete="off"
                spellCheck={false}
                className="font-mono text-xs"
                placeholder={graphSecret === "set" ? "gespeichert" : "-----BEGIN PRIVATE KEY-----"}
              />
            ) : (
              <Input
                id="m-secret"
                name="secret"
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                maxLength={512}
                autoComplete="new-password"
                placeholder={graphSecret === "set" ? "••••••••" : ""}
              />
            )}
          </Field>
        </div>
      )}

      <Field
        label="Absender"
        htmlFor="m-from"
        required
        hint={
          transport === "graph"
            ? "Adresse eines Postfachs im Mandanten, z. B. ein freigegebenes Postfach"
            : "z. B. Zeiterfassung <no-reply@firma.de>"
        }
      >
        <Input id="m-from" name="from" value={from} onChange={(e) => setFrom(e.target.value)} required maxLength={255} autoComplete="off" />
      </Field>

      <Banner state={last === "save" ? saved : last === "test" ? tested : removed} />

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="submit" variant="outline" formAction={testAction} disabled={busy} onClick={() => setLast("test")}>
          Testmail senden
        </Button>
        <Button type="submit" disabled={busy} onClick={() => setLast("save")}>
          Speichern
        </Button>
      </div>
    </form>
  );
}

/** Environment mode: nothing to edit, but the test button still works. */
export function EnvTestForm() {
  const [state, action, pending] = useActionState<MailFormState, FormData>(testMailSettingsAction, {});
  return (
    <form action={action} className="space-y-3">
      <Banner state={state} />
      <Button type="submit" variant="outline" disabled={pending}>
        Testmail senden
      </Button>
    </form>
  );
}

