"use client";

import * as React from "react";
import { useActionState } from "react";
import { Copy, Link2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  createCalendarFeedAction,
  removeCalendarFeedAction,
  type CalendarFeedState,
} from "./actions";

export function CalendarFeedForm({ hasFeed, scope }: { hasFeed: boolean; scope: "own" | "team" }) {
  // One state for both buttons, so the latest result always decides what to show.
  const [state, action, pending] = useActionState<CalendarFeedState, FormData>(
    (prev, fd) => (fd.get("intent") === "remove" ? removeCalendarFeedAction(prev, fd) : createCalendarFeedAction(prev, fd)),
    {},
  );
  const [copied, setCopied] = React.useState(false);
  const url = state.url;
  const active = url ? true : state.removed ? false : hasFeed;

  return (
    <div className="space-y-4">
      {url && (
        <div className="space-y-3 rounded-xl border border-teal/20 bg-teal/5 p-4">
          <p className="text-sm text-ink">
            Ihre Kalenderadresse. Sie wird nur jetzt angezeigt. Wer sie kennt, sieht den Kalender: behandeln
            Sie sie wie ein Passwort.
          </p>
          <code className="block break-all rounded-lg bg-white px-3 py-2 text-xs text-ink">{url}</code>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void navigator.clipboard?.writeText(url).then(() => setCopied(true));
            }}
          >
            <Copy className="h-4 w-4" />
            {copied ? "Kopiert" : "Adresse kopieren"}
          </Button>
          <p className="text-xs text-muted">
            In Outlook oder Google Kalender als Kalender aus dem Internet abonnieren (nicht importieren).
            Der Kalender zeigt {scope === "team" ? "alle Kolleginnen und Kollegen" : "Ihre eigenen Abwesenheiten"} mit
            Name und Zeitraum als „abwesend“ (Urlaub nur, wenn die Verwaltung das eingeschaltet hat), nie mit Notiz oder Stunden.
          </p>
        </div>
      )}
      {!url && active && (
        <p className="text-sm text-muted">
          Ein Kalender-Abo ist eingerichtet. Die Adresse wird aus Sicherheitsgründen nicht erneut angezeigt;
          Erneuern erzeugt eine neue und sperrt die alte.
        </p>
      )}
      {!url && !active && (
        <p className="text-sm text-muted">
          Zeigt {scope === "team" ? "die Abwesenheiten des Teams" : "Ihre eigenen Abwesenheiten"} in Ihrem
          Kalender, ohne Grund, Notiz oder Stunden.
        </p>
      )}
      {state.error && (
        <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{state.error}</p>
      )}
      <form action={action} onSubmit={() => setCopied(false)} className="flex flex-wrap gap-2">
        <Button type="submit" name="intent" value="create" variant={active ? "outline" : "primary"} size="sm" disabled={pending}>
          <Link2 className="h-4 w-4" />
          {active ? "Adresse erneuern" : "Kalender-Abo einrichten"}
        </Button>
        {active && (
          <Button type="submit" name="intent" value="remove" variant="ghost" size="sm" disabled={pending}>
            <Trash2 className="h-4 w-4" />
            Entfernen
          </Button>
        )}
      </form>
    </div>
  );
}
