"use client";

import * as React from "react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { Select } from "@/components/ui/input";
import { savePreferencesAction, type PreferencesState } from "./actions";

type Email = "OFF" | "IMMEDIATE" | "DIGEST";

export interface KindRow {
  key: string;
  label: string;
  mandatory: boolean;
  behaviour: boolean;
  inApp: boolean;
  email: Email;
}

export interface GroupRows {
  key: string;
  label: string;
  rows: KindRow[];
}

interface Props {
  /** Which part of the page this form saves; the server only touches that part. */
  section: "own" | "admin";
  groups: GroupRows[];
  /** Mail is set up on this server; without it the mail choices are hidden. */
  mailOn: boolean;
  /** The cron endpoint is set up; without it nothing would send a digest. */
  digestOn: boolean;
  /** Offer "Alle an / Alle aus" per group (administrators, who have many kinds). */
  bulk: boolean;
}

export function PreferencesForm({ section, groups, mailOn, digestOn, bulk }: Props) {
  const [state, action, pending] = useActionState<PreferencesState, FormData>(savePreferencesAction, {});
  const [values, setValues] = React.useState(() => {
    const map: Record<string, { inApp: boolean; email: Email }> = {};
    for (const g of groups) for (const r of g.rows) map[r.key] = { inApp: r.inApp, email: r.email };
    return map;
  });

  function set(key: string, patch: Partial<{ inApp: boolean; email: Email }>) {
    setValues((v) => ({ ...v, [key]: { ...v[key]!, ...patch } }));
  }
  function setGroup(g: GroupRows, on: boolean) {
    setValues((v) => {
      const next = { ...v };
      for (const r of g.rows) if (!r.mandatory) next[r.key] = { inApp: on, email: on && mailOn ? "IMMEDIATE" : "OFF" };
      return next;
    });
  }

  return (
    <form action={action} className="space-y-6">
      <input type="hidden" name="section" value={section} />
      {groups.map((g) => (
        <fieldset key={g.key} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <legend className="text-sm font-semibold text-ink">{g.label}</legend>
            {bulk && (
              <span className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setGroup(g, true)}>
                  Alle an
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setGroup(g, false)}>
                  Alle aus
                </Button>
              </span>
            )}
          </div>
          <div className="overflow-hidden rounded-xl border border-black/[0.06]">
            <table className="w-full text-sm">
              <thead className="bg-surface text-left text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Meldung</th>
                  <th className="w-24 px-3 py-2 font-medium">In der App</th>
                  {mailOn && <th className="w-56 px-3 py-2 font-medium">Per E-Mail</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06]">
                {g.rows.map((r) => {
                  const v = values[r.key]!;
                  return (
                    <tr key={r.key}>
                      <td className="px-3 py-2 text-ink">
                        <span className="inline-flex items-center gap-1">
                          {r.label}
                          {r.mandatory && <span className="text-xs text-muted">(Pflicht)</span>}
                          {r.behaviour && (
                            <InfoHint>
                              Diese Meldung zeigt das Verhalten einzelner Beschäftigter. Eine Auswertung zur
                              Überwachung kann der Zustimmung des Betriebsrats bedürfen (§ 87 Abs. 1 Nr. 6 BetrVG).
                            </InfoHint>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          name={r.mandatory ? undefined : `inApp:${r.key}`}
                          checked={r.mandatory ? true : v.inApp}
                          disabled={r.mandatory}
                          onChange={(e) => set(r.key, { inApp: e.target.checked })}
                          aria-label={`${r.label}: in der App`}
                          className="h-4 w-4 accent-teal"
                        />
                      </td>
                      {mailOn && (
                        <td className="px-3 py-2">
                          {r.mandatory ? (
                            <span className="text-xs text-muted">Sofort</span>
                          ) : (
                            <Select
                              name={`email:${r.key}`}
                              value={v.email === "DIGEST" && !digestOn ? "IMMEDIATE" : v.email}
                              onChange={(e) => set(r.key, { email: e.target.value as Email })}
                              aria-label={`${r.label}: per E-Mail`}
                              className="h-8 text-xs"
                            >
                              <option value="OFF">Aus</option>
                              <option value="IMMEDIATE">Sofort</option>
                              {digestOn && <option value="DIGEST">Tägliche Zusammenfassung</option>}
                            </Select>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </fieldset>
      ))}

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          Speichern
        </Button>
        {state.ok && <span className="text-sm text-teal">Gespeichert.</span>}
        {state.error && <span className="text-sm text-danger">{state.error}</span>}
      </div>
    </form>
  );
}
