"use client";

import * as React from "react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";

/** The shape the two forwarding actions (employee and admin) return. */
export interface ForwardingActionState {
  ok?: boolean;
  message?: string;
  error?: string;
}

/**
 * Switches the forwarding of new mail to the substitute on or off for one open
 * or approved absence that has not ended (#93). Give a `key` built from the
 * stored value, so after a save the box starts from what is stored.
 */
export function ForwardingToggleForm({
  absenceId,
  forwarded,
  action,
  idPrefix,
}: {
  absenceId: string;
  forwarded: boolean;
  action: (prev: ForwardingActionState | undefined, formData: FormData) => Promise<ForwardingActionState>;
  idPrefix: string;
}) {
  const [state, formAction, pending] = useActionState<ForwardingActionState, FormData>(action, {});
  const boxId = `${idPrefix}-forward-${absenceId}`;
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="absenceId" value={absenceId} />
      <label htmlFor={boxId} className="flex items-center gap-2 text-xs text-ink">
        <input
          id={boxId}
          type="checkbox"
          name="forwardMail"
          defaultChecked={forwarded}
          className="h-4 w-4 rounded-sm border-black/20 accent-lime"
        />
        E-Mails an die Vertretung weiterleiten
      </label>
      <Button type="submit" variant="secondary" disabled={pending} className="h-8 px-3 text-xs">
        Übernehmen
      </Button>
      {state.error && <span className="text-xs font-medium text-danger">{state.error}</span>}
      {state.ok && state.message && <span className="text-xs font-medium text-lime-dark">{state.message}</span>}
    </form>
  );
}
