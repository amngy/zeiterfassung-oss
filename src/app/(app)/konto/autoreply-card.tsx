"use client";

import * as React from "react";
import { useActionState } from "react";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import type { ExternalAudience } from "@/lib/autoreply/types";
import type { ReplyLanguage } from "@/lib/autoreply/policy";
import { saveAutoReplyProfileAction, type AccountState } from "./actions";
import type { StateTone } from "./autoreply-view";

export interface AutoReplyCardProps {
  /** The effective switch (the policy default when the employee has not chosen). */
  enabled: boolean;
  language: ReplyLanguage | "";
  externalAudience: ExternalAudience | "";
  substituteNote: string;
  /** "Standard der Firma: …" labels for the two selects that may stay empty. */
  languageDefault: string;
  audienceDefault: string;
  /** External choices, never wider than the admin allows. */
  audienceOptions: { value: ExternalAudience; label: string }[];
  state: { text: string; tone: StateTone };
  /** The forwarding line, or null. */
  forwarding: string | null;
  /** The exact text of the next block (plain), or null when none is in view. */
  preview: { subject: string; internal: string; external: string | null; note: string } | null;
}

const LANGUAGE_OPTIONS: { value: ReplyLanguage; label: string }[] = [
  { value: "de", label: "Deutsch" },
  { value: "en", label: "Englisch" },
  { value: "both", label: "Deutsch und Englisch" },
];

const TONE: Record<StateTone, string> = {
  neutral: "text-muted",
  warning: "text-amber-800",
  danger: "text-danger",
  lime: "text-lime-dark",
};

/**
 * Mein Konto › Abwesenheitsnotiz. The employee chooses whether and how the
 * out-of-office reply is written; the app does the rest. Sie-Form like the page.
 */
export function AutoReplyCard(props: AutoReplyCardProps) {
  const [state, action, pending] = useActionState<AccountState, FormData>(saveAutoReplyProfileAction, {});
  // Controlled, so the choices survive React's form reset after the save.
  const [enabled, setEnabled] = React.useState(props.enabled);
  const [language, setLanguage] = React.useState<string>(props.language);
  const [audience, setAudience] = React.useState<string>(props.externalAudience);
  const [note, setNote] = React.useState(props.substituteNote);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Abwesenheitsnotiz
          {enabled ? <Badge tone="lime">eingeschaltet</Badge> : <Badge tone="neutral">aus</Badge>}
        </CardTitle>
        <CardDescription>
          Während einer genehmigten Abwesenheit antwortet Ihr Postfach automatisch. Bei Krankheit und anderen
          persönlichen Gründen steht immer nur, dass Sie nicht erreichbar sind.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <form action={action} className="space-y-4">
          <label className="flex items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              name="enabled"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded-sm border-black/20 accent-lime"
            />
            <span className="text-ink">Abwesenheitsnotiz einschalten</span>
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Sprache der Notiz" htmlFor="ar-lang" hint={props.languageDefault}>
              <Select id="ar-lang" name="language" value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="">Wie von der Firma vorgegeben</option>
                {LANGUAGE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Wer die Notiz außen bekommt" htmlFor="ar-audience" hint={props.audienceDefault}>
              <Select id="ar-audience" name="externalAudience" value={audience} onChange={(e) => setAudience(e.target.value)}>
                <option value="">Wie von der Firma vorgegeben</option>
                {props.audienceOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="Zusatz in der Notiz" htmlFor="ar-note" hint="optional, eine Zeile">
            <Input
              id="ar-note"
              name="substituteNote"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
              autoComplete="off"
              placeholder="z. B. Bitte Anrufe am Vormittag an die Vertretung"
            />
          </Field>

          {state.ok && (
            <p className="flex items-center gap-2 rounded-lg bg-lime/15 px-3 py-2 text-sm font-medium text-lime-dark">
              <Check className="h-4 w-4" /> {state.message}
            </p>
          )}
          {state.error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{state.error}</p>}

          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              Speichern
            </Button>
          </div>
        </form>

        <div className="space-y-2 border-t border-black/[0.06] pt-4 text-sm">
          <p className={cn("font-medium", TONE[props.state.tone])}>{props.state.text}</p>
          {props.forwarding && <p className="text-xs text-muted">{props.forwarding}</p>}
        </div>

        {props.preview && (
          <div className="space-y-2">
            <p className="text-xs text-muted">{props.preview.note}</p>
            <div className="rounded-lg bg-surface p-3 text-sm text-ink">
              <p className="mb-2 text-xs font-medium text-muted">Betreff: {props.preview.subject}</p>
              <p className="mb-1 text-xs font-medium text-muted">Intern</p>
              <pre className="whitespace-pre-wrap font-sans">{props.preview.internal}</pre>
              {props.preview.external !== null && (
                <>
                  <p className="mb-1 mt-3 text-xs font-medium text-muted">Extern</p>
                  <pre className="whitespace-pre-wrap font-sans">{props.preview.external}</pre>
                </>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
