"use client";

import * as React from "react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Banner } from "../einstellungen/settings-forms";
import {
  saveAutoReplyConnectionAction,
  testAutoReplyConnectionAction,
  type AutoReplyAdminState,
} from "./actions";

export interface ConnectionFormInitial {
  /** The provider the form shows. */
  provider: "graph" | "google";
  /** Switched on in the app. */
  on: boolean;
  tenantId: string;
  clientId: string;
  credential: "secret" | "certificate";
  /** Whether a secret or key is stored (never its value). */
  secretSet: boolean;
  clientEmail: string;
}

const CREDENTIAL_LABEL = {
  certificate: "Zertifikat (empfohlen)",
  secret: "Geheimer Clientschlüssel",
} as const;

/**
 * The connection of the out-of-office reply. The select "Aus" only switches the
 * reply off: the fields of the last provider stay, so nothing has to be typed
 * again. Secrets are never shown; an empty field keeps the stored one.
 */
export function ConnectionForm({ initial }: { initial: ConnectionFormInitial }) {
  const [saved, saveAction, savePending] = useActionState<AutoReplyAdminState, FormData>(saveAutoReplyConnectionAction, {});
  const [tested, testAction, testPending] = useActionState<AutoReplyAdminState, FormData>(testAutoReplyConnectionAction, {});
  const [last, setLast] = React.useState<"save" | "test">("save");
  const busy = savePending || testPending;

  // Controlled, so the choices survive React's form reset after an action.
  const [on, setOn] = React.useState(initial.on);
  const [provider, setProvider] = React.useState(initial.provider);
  const [tenantId, setTenantId] = React.useState(initial.tenantId);
  const [clientId, setClientId] = React.useState(initial.clientId);
  const [credential, setCredential] = React.useState(initial.credential);
  const [secret, setSecret] = React.useState("");
  const [serviceAccount, setServiceAccount] = React.useState("");

  const choice = on ? provider : "off";
  const stored = initial.secretSet ? "gespeichert – leer lassen, um beizubehalten" : undefined;
  const shown = last === "save" ? saved : tested;

  return (
    <form action={saveAction} className="space-y-4">
      <input type="hidden" name="provider" value={provider} />
      {on && <input type="hidden" name="enabled" value="on" />}

      <Field label="Anbieter" htmlFor="ar-provider" required>
        <Select
          id="ar-provider"
          value={choice}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "off") setOn(false);
            else {
              setOn(true);
              setProvider(v as "graph" | "google");
            }
          }}
        >
          <option value="off">Aus</option>
          <option value="graph">Microsoft 365</option>
          <option value="google">Google Workspace</option>
        </Select>
      </Field>

      {provider === "graph" ? (
        <div className="space-y-4">
          <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">
            Microsoft 365 braucht die Anwendungsberechtigung <span className="font-mono">MailboxSettings.ReadWrite</span>,
            eingeschränkt über RBAC für Anwendungen auf die Mitarbeitenden (ohne tenantweite Zustimmung). Siehe
            README, Abschnitt „Out-of-office reply and forwarding“.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Verzeichnis-ID (Mandant)" htmlFor="ar-tenant" required>
              <Input
                id="ar-tenant"
                name="tenantId"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                required={on}
                maxLength={253}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <Field label="Anwendungs-ID (Client)" htmlFor="ar-client" required>
              <Input
                id="ar-client"
                name="clientId"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                required={on}
                maxLength={36}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
          </div>
          <Field label="Anmeldung" htmlFor="ar-credential" required>
            <Select
              id="ar-credential"
              name="credential"
              value={credential}
              onChange={(e) => setCredential(e.target.value as "secret" | "certificate")}
            >
              {(Object.keys(CREDENTIAL_LABEL) as ("secret" | "certificate")[]).map((c) => (
                <option key={c} value={c}>
                  {CREDENTIAL_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={credential === "certificate" ? "Zertifikat und privater Schlüssel (PEM)" : "Geheimer Clientschlüssel"}
            htmlFor="ar-secret"
            hint={stored}
          >
            {credential === "certificate" ? (
              <Textarea
                id="ar-secret"
                name="secret"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                rows={5}
                maxLength={16000}
                autoComplete="off"
                spellCheck={false}
                className="font-mono text-xs"
                placeholder={initial.secretSet ? "gespeichert" : "-----BEGIN PRIVATE KEY-----"}
              />
            ) : (
              <Input
                id="ar-secret"
                name="secret"
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                maxLength={512}
                autoComplete="new-password"
                placeholder={initial.secretSet ? "••••••••" : ""}
              />
            )}
          </Field>
        </div>
      ) : (
        <div className="space-y-4">
          <Field
            label="JSON-Schlüssel des Dienstkontos"
            htmlFor="ar-service"
            hint={initial.secretSet && initial.clientEmail ? `gespeichert für ${initial.clientEmail}` : "leer lassen = unverändert"}
            info="Die Domänenweite Delegation für den Bereich https://www.googleapis.com/auth/gmail.settings.basic ist in der Google-Verwaltungskonsole einzurichten."
          >
            <Textarea
              id="ar-service"
              name="serviceAccount"
              value={serviceAccount}
              onChange={(e) => setServiceAccount(e.target.value)}
              rows={5}
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-xs"
              placeholder={initial.secretSet ? "gespeichert" : '{ "type": "service_account", … }'}
            />
          </Field>
        </div>
      )}

      <Banner state={shown} />

      <div className="flex flex-wrap justify-end gap-2">
        <span className="mr-auto self-center text-xs text-muted">
          Der Test liest nur Ihr eigenes Postfach und ändert nichts.
        </span>
        <Button
          type="submit"
          variant="outline"
          formAction={testAction}
          formNoValidate
          disabled={busy}
          onClick={() => setLast("test")}
        >
          Verbindung testen
        </Button>
        <Button type="submit" disabled={busy} onClick={() => setLast("save")}>
          Speichern
        </Button>
      </div>
    </form>
  );
}

/** Environment mode: nothing to edit, the test still works (it reads the environment settings). */
export function EnvConnectionTest() {
  const [state, action, pending] = useActionState<AutoReplyAdminState, FormData>(testAutoReplyConnectionAction, {});
  return (
    <form action={action} className="space-y-3">
      <Banner state={state} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted">Der Test liest nur Ihr eigenes Postfach und ändert nichts.</span>
        <Button type="submit" variant="outline" disabled={pending}>
          Verbindung testen
        </Button>
      </div>
    </form>
  );
}
