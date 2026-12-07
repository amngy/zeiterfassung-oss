"use client";

import * as React from "react";
import { useActionState } from "react";
import { Copy, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { createApiTokenAction, type ApiTokenState } from "./actions";

export function CreateApiTokenForm() {
  const [state, action, pending] = useActionState<ApiTokenState, FormData>(createApiTokenAction, {});
  const [copied, setCopied] = React.useState(false);
  return (
    <div className="space-y-4">
      <form action={action} onSubmit={() => setCopied(false)} className="flex flex-wrap items-end gap-3">
        <Field label="Bezeichnung" htmlFor="api-token-label" className="min-w-[14rem] flex-1">
          <Input id="api-token-label" name="label" placeholder="z. B. Intranet" maxLength={60} required />
        </Field>
        <Button type="submit" disabled={pending}>
          <Plus className="h-4 w-4" />
          Token erstellen
        </Button>
      </form>
      {state.error && (
        <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{state.error}</p>
      )}
      {state.token && (
        <div className="space-y-3 rounded-xl border border-teal/20 bg-teal/5 p-4">
          <p className="text-sm text-ink">
            Token für <strong>„{state.label}“</strong>. Er wird nur jetzt angezeigt. Bewahren Sie ihn wie ein
            Passwort auf.
          </p>
          <code className="block break-all rounded-lg bg-white px-3 py-2 text-xs text-ink">{state.token}</code>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void navigator.clipboard?.writeText(state.token ?? "").then(() => setCopied(true));
            }}
          >
            <Copy className="h-4 w-4" />
            {copied ? "Kopiert" : "Token kopieren"}
          </Button>
        </div>
      )}
    </div>
  );
}
