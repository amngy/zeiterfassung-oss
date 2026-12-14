"use client";

import * as React from "react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { ABSENCE_KINDS, ABSENCE_LABEL } from "@/lib/time/absence-kinds";
import type { AbsenceKind } from "@/lib/time/types";
import type { ExternalAudience } from "@/lib/autoreply/types";
import { DEFAULT_TEMPLATES, PLACEHOLDERS, PLACEHOLDER_HELP, formatReplyDate, renderLines, type Placeholder } from "@/lib/autoreply/templates";
import type { ReplyLanguage, TemplateName } from "@/lib/autoreply/policy";
import { Banner } from "../einstellungen/settings-forms";
import { saveAutoReplyPolicyAction, type AutoReplyAdminState } from "./actions";
import { AUDIENCE_LABEL, LANGUAGE_LABEL, MODE_LABEL, PROTECTED_KINDS } from "@/lib/autoreply/labels";

type Lang = "de" | "en";
type Field2 = "internal" | "external";
type Texts = Record<TemplateName, Record<Lang, Record<Field2, string>>>;

export interface PolicyFormInitial {
  mode: "optIn" | "optOut";
  types: AbsenceKind[];
  vacationWording: boolean;
  maxExternalAudience: ExternalAudience;
  lookAheadDays: number;
  defaultLanguage: ReplyLanguage;
  forwardingAllowed: boolean;
  allowedForwardDomains: string[];
  /** The eight texts as they are in force (stored override or default). */
  texts: Texts;
}

// Field names of the eight template textareas, as the server action reads them.
const fieldName = (n: TemplateName, l: Lang, f: Field2) => `tpl_${n}_${l}_${f}`;

const TEMPLATE_LABEL: Record<TemplateName, string> = { vacation: "Mit Urlaubswortlaut", neutral: "Neutral" };
const TEXT_LABEL: Record<Field2, string> = { internal: "Intern (Kolleginnen und Kollegen)", external: "Extern (alle anderen)" };
const SAMPLE: Record<Placeholder, string> = {
  name: "Maria Muster",
  bis: "",
  zurueck: "",
  vertretung: "Max Beispiel",
  vertretungEmail: "max.beispiel@firma.de",
};

/** Sample values for the preview: a three-day absence in March 2027. */
function sampleValues(lang: Lang): Record<Placeholder, string> {
  return { ...SAMPLE, bis: formatReplyDate("2027-03-12", lang), zurueck: formatReplyDate("2027-03-15", lang) };
}

/** The unknown placeholders of a text, so the admin sees a typo before saving. */
function unknown(text: string): string[] {
  const bad = new Set<string>();
  for (const m of text.matchAll(/\{(\w+)\}/g)) if (!(PLACEHOLDERS as readonly string[]).includes(m[1]!)) bad.add(`{${m[1]}}`);
  return [...bad];
}

/**
 * The rules and the texts of the out-of-office reply, one form (the server reads
 * every field at once). The preview renders the texts with sample values; it
 * uses the same placeholder rules as the server, so a line with an empty value
 * is dropped as it would be in a mailbox.
 */
export function PolicyForm({ initial }: { initial: PolicyFormInitial }) {
  const [state, action, pending] = useActionState<AutoReplyAdminState, FormData>(saveAutoReplyPolicyAction, {});
  const [mode, setMode] = React.useState(initial.mode);
  const [types, setTypes] = React.useState<AbsenceKind[]>(initial.types);
  const [vacationWording, setVacationWording] = React.useState(initial.vacationWording);
  const [maxAudience, setMaxAudience] = React.useState<ExternalAudience>(initial.maxExternalAudience);
  const [lookAhead, setLookAhead] = React.useState(String(initial.lookAheadDays));
  const [language, setLanguage] = React.useState<ReplyLanguage>(initial.defaultLanguage);
  const [forwarding, setForwarding] = React.useState(initial.forwardingAllowed);
  const [domains, setDomains] = React.useState(initial.allowedForwardDomains.join("\n"));
  const [texts, setTexts] = React.useState<Texts>(initial.texts);
  const [previewTemplate, setPreviewTemplate] = React.useState<TemplateName>("vacation");
  const [previewLang, setPreviewLang] = React.useState<Lang>("de");

  const setText = (n: TemplateName, l: Lang, f: Field2, value: string) =>
    setTexts((t) => ({ ...t, [n]: { ...t[n], [l]: { ...t[n][l], [f]: value } } }));
  const restore = (n: TemplateName, l: Lang, f: Field2) => setText(n, l, f, DEFAULT_TEMPLATES[n][l][f]);
  const restoreAll = () => setTexts(structuredClone(DEFAULT_TEMPLATES) as Texts);
  const toggleType = (k: AbsenceKind) =>
    setTypes((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]));

  const preview = renderLines(texts[previewTemplate][previewLang].internal, sampleValues(previewLang));
  const previewExternal = renderLines(texts[previewTemplate][previewLang].external, sampleValues(previewLang));

  return (
    <form action={action} className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Regeln</CardTitle>
          <CardDescription>Wer eine Notiz bekommt, für welche Abwesenheiten und mit welchem Wortlaut.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Field label="Einschalten" htmlFor="pol-mode" required>
            <Select id="pol-mode" name="mode" value={mode} onChange={(e) => setMode(e.target.value as "optIn" | "optOut")}>
              {(Object.keys(MODE_LABEL) as ("optIn" | "optOut")[]).map((m) => (
                <option key={m} value={m}>
                  {MODE_LABEL[m]}
                </option>
              ))}
            </Select>
          </Field>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-ink">Abwesenheiten mit Notiz</legend>
            <p className="text-xs text-muted">
              Stundenweise Abwesenheiten lösen nie eine Notiz aus. Alle Arten außer Urlaub erhalten immer den neutralen Text.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {ABSENCE_KINDS.map((k) => (
                <label key={k} className="flex items-start gap-2.5 rounded-xl border border-black/10 bg-white px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    name="types"
                    value={k}
                    checked={types.includes(k)}
                    onChange={() => toggleType(k)}
                    className="mt-0.5 h-4 w-4 rounded-sm border-black/20 accent-lime"
                  />
                  <span>
                    <span className="font-medium text-ink">{ABSENCE_LABEL[k]}</span>
                    <span className="block text-xs text-muted">
                      {(PROTECTED_KINDS as readonly string[]).includes(k)
                        ? "immer neutraler Text (besonders geschützt)"
                        : k === "VACATION"
                          ? vacationWording
                            ? "mit Urlaubswortlaut"
                            : "neutraler Text"
                          : "neutraler Text"}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <label className="flex items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              name="vacationWording"
              checked={vacationWording}
              onChange={(e) => setVacationWording(e.target.checked)}
              className="h-4 w-4 rounded-sm border-black/20 accent-lime"
            />
            <span className="text-ink">Bei Urlaub das Wort „Urlaub“ verwenden</span>
          </label>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Weiteste Empfängergruppe extern" htmlFor="pol-audience" required info="Mitarbeitende dürfen nur engere Gruppen wählen.">
              <Select id="pol-audience" name="maxExternalAudience" value={maxAudience} onChange={(e) => setMaxAudience(e.target.value as ExternalAudience)}>
                {(Object.keys(AUDIENCE_LABEL) as ExternalAudience[]).map((a) => (
                  <option key={a} value={a}>
                    {AUDIENCE_LABEL[a]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Vorlauf in Tagen" htmlFor="pol-lookahead" required hint="0 bis 365" info="Eine Notiz wird so viele Tage vor Beginn eingetragen.">
              <Input
                id="pol-lookahead"
                name="lookAheadDays"
                type="number"
                min={0}
                max={365}
                step={1}
                value={lookAhead}
                onChange={(e) => setLookAhead(e.target.value)}
                required
              />
            </Field>
            <Field label="Standardsprache" htmlFor="pol-language" required>
              <Select id="pol-language" name="defaultLanguage" value={language} onChange={(e) => setLanguage(e.target.value as ReplyLanguage)}>
                {(Object.keys(LANGUAGE_LABEL) as ReplyLanguage[]).map((l) => (
                  <option key={l} value={l}>
                    {LANGUAGE_LABEL[l]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="space-y-3 rounded-xl bg-surface p-4">
            <label className="flex items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                name="forwardingAllowed"
                checked={forwarding}
                onChange={(e) => setForwarding(e.target.checked)}
                className="h-4 w-4 rounded-sm border-black/20 accent-lime"
              />
              <span className="text-ink">Weiterleitung an die Vertretung erlauben</span>
            </label>
            <Field
              label="Erlaubte Domains der Vertretung"
              htmlFor="pol-domains"
              hint="leer = Domain der Absenderadresse"
              info="Die Weiterleitung geht nur an Adressen dieser Domains. Eine Unterdomain zählt als eigene Domain. Eine pro Zeile oder mit Komma getrennt."
            >
              <Textarea
                id="pol-domains"
                name="allowedForwardDomains"
                value={domains}
                onChange={(e) => setDomains(e.target.value)}
                rows={2}
                spellCheck={false}
                placeholder="firma.de"
              />
            </Field>
            <p className="text-xs text-muted">
              Die Vertretung sieht danach alle neuen E-Mails der Abwesenheit. Der Anbieter kann externe Weiterleitung
              zusätzlich sperren.
            </p>
          </div>

          <Banner state={state} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Texte</CardTitle>
              <CardDescription>
                Die Platzhalter werden beim Eintragen ersetzt. Eine Zeile mit leerem Platzhalter entfällt (z. B. ohne
                Vertretung).
              </CardDescription>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={restoreAll}>
              Alle Standardtexte wiederherstellen
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <p className="text-xs text-muted">
            {PLACEHOLDERS.map((p) => (
              <span key={p} className="mr-3 inline-block">
                <code className="rounded bg-surface px-1 font-mono text-ink">{`{${p}}`}</code> {PLACEHOLDER_HELP[p]}
              </span>
            ))}
          </p>

          {(["vacation", "neutral"] as TemplateName[]).map((n) => (
            <div key={n} className="space-y-4">
              <h3 className="text-sm font-semibold text-ink">{TEMPLATE_LABEL[n]}</h3>
              {(["de", "en"] as Lang[]).map((l) => (
                <div key={l} className="grid gap-4 lg:grid-cols-2">
                  {(["internal", "external"] as Field2[]).map((f) => {
                    const id = fieldName(n, l, f);
                    const bad = unknown(texts[n][l][f]);
                    return (
                      <Field
                        key={id}
                        label={`${l === "de" ? "Deutsch" : "Englisch"} · ${TEXT_LABEL[f]}`}
                        htmlFor={id}
                        error={bad.length ? `Unbekannter Platzhalter ${bad.join(", ")}` : undefined}
                      >
                        <Textarea
                          id={id}
                          name={id}
                          value={texts[n][l][f]}
                          onChange={(e) => setText(n, l, f, e.target.value)}
                          rows={5}
                          maxLength={2000}
                          className="font-mono text-xs"
                        />
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => restore(n, l, f)}
                            className="text-xs font-medium text-teal hover:underline"
                          >
                            Standard wiederherstellen
                          </button>
                        </div>
                      </Field>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}

          <div className="space-y-3 rounded-xl border border-black/10 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-sm font-semibold text-ink">Vorschau</h3>
              <Select
                aria-label="Vorlage der Vorschau"
                value={previewTemplate}
                onChange={(e) => setPreviewTemplate(e.target.value as TemplateName)}
                className="h-8 w-auto text-xs"
              >
                <option value="vacation">Mit Urlaubswortlaut</option>
                <option value="neutral">Neutral</option>
              </Select>
              <Select
                aria-label="Sprache der Vorschau"
                value={previewLang}
                onChange={(e) => setPreviewLang(e.target.value as Lang)}
                className="h-8 w-auto text-xs"
              >
                <option value="de">Deutsch</option>
                <option value="en">Englisch</option>
              </Select>
              <span className="text-xs text-muted">Beispiel: Maria Muster, Vertretung Max Beispiel</span>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              <div>
                <p className="mb-1 text-xs font-medium text-muted">Intern</p>
                <pre className="whitespace-pre-wrap rounded-lg bg-surface p-3 font-sans text-sm text-ink">{preview.join("\n")}</pre>
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-muted">Extern</p>
                <pre className="whitespace-pre-wrap rounded-lg bg-surface p-3 font-sans text-sm text-ink">
                  {previewExternal.join("\n")}
                </pre>
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              Regeln und Texte speichern
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
