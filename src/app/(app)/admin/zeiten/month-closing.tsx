"use client";

import { useActionState } from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { closeMonthAction, reopenMonthAction, type MonthClosingState } from "./actions";

/** Monatsabschluss controls for the month shown in Alle Zeiten (#16). */
export function MonthClosingControls({
  userId,
  userName,
  monthKey,
  monthLabel,
  closedNote,
}: {
  userId: string;
  userName: string;
  monthKey: string;
  monthLabel: string;
  /** "Abgeschlossen am 01.12.2026 von …" when closed, else null. */
  closedNote: string | null;
}) {
  const [closeState, close, closing] = useActionState<MonthClosingState, FormData>(closeMonthAction, {});
  const [reopenState, reopen, reopening] = useActionState<MonthClosingState, FormData>(reopenMonthAction, {});
  const error = closedNote ? reopenState.error : closeState.error;

  return (
    <div className="space-y-2 rounded-xl border border-black/10 bg-surface/60 px-4 py-3 text-sm">
      {closedNote ? (
        <form action={reopen} className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <Lock className="h-4 w-4" /> {closedNote}
          </span>
          <input type="hidden" name="userId" value={userId} />
          <input type="hidden" name="monat" value={monthKey} />
          <Input
            name="reason"
            required
            minLength={3}
            maxLength={500}
            placeholder="Grund für das Wiederöffnen"
            aria-label="Grund für das Wiederöffnen"
            className="h-9 min-w-64 flex-1"
          />
          <Button type="submit" variant="outline" size="sm" disabled={reopening}>
            Wieder öffnen
          </Button>
        </form>
      ) : (
        <form action={close} className="flex flex-wrap items-center gap-2">
          <span className="text-ink">
            {monthLabel} ist offen. Nach dem Abschluss sind keine Änderungen an diesem Monat mehr möglich.
          </span>
          <input type="hidden" name="userId" value={userId} />
          <input type="hidden" name="monat" value={monthKey} />
          <Button type="submit" variant="secondary" size="sm" name="scope" value="one" disabled={closing}>
            Für {userName} abschließen
          </Button>
          <Button type="submit" variant="outline" size="sm" name="scope" value="all" disabled={closing}>
            Für alle abschließen
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
