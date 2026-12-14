"use client";

import * as React from "react";
import { useActionState } from "react";
import { Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { revertNoBreakAction, type NoBreakState } from "./actions";

/**
 * Undo one run. The confirmed entries get a new version without the
 * confirmation; nothing is deleted and the history keeps both versions.
 */
export function RevertNoBreakForm({ runId }: { runId: string }) {
  const [state, action, pending] = useActionState<NoBreakState, FormData>(revertNoBreakAction, {});
  const [open, setOpen] = React.useState(false);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-danger/30 px-2.5 py-1.5 text-xs font-medium text-danger hover:bg-danger/10"
      >
        <Undo2 className="h-3.5 w-3.5" />
        zurücknehmen
      </button>
    );
  }

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="runId" value={runId} />
      <Input
        name="reason"
        required
        minLength={3}
        maxLength={500}
        placeholder="Grund der Rücknahme"
        className="h-8 text-xs"
      />
      <div className="flex items-center gap-1.5">
        <Button type="submit" size="sm" variant="secondary" disabled={pending}>
          Bestätigen
        </Button>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-muted hover:text-ink">
          Abbrechen
        </button>
      </div>
      {state.error && <p className="text-xs font-medium text-danger">{state.error}</p>}
      {state.ok && state.message && <p className="text-xs font-medium text-lime-dark">{state.message}</p>}
    </form>
  );
}
