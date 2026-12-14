"use client";

import * as React from "react";
import { useActionState } from "react";
import { Input } from "@/components/ui/input";
import { syncAutoReplyNowAction, saveMailboxOverrideAction, type AutoReplyAdminState } from "./actions";

/** Small inline feedback under a row. Only the message of this row is shown. */
function RowMessage({ state }: { state: AutoReplyAdminState }) {
  if (state.error) return <span className="text-xs font-medium text-danger">{state.error}</span>;
  if (state.ok && state.message) return <span className="text-xs font-medium text-lime-dark">{state.message}</span>;
  return null;
}

/** "Jetzt synchronisieren" for one employee: writes the reply and the rule now. */
export function SyncNowForm({ userId }: { userId: string }) {
  const [state, action, pending] = useActionState<AutoReplyAdminState, FormData>(syncAutoReplyNowAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center justify-end gap-2">
      <input type="hidden" name="userId" value={userId} />
      <button
        type="submit"
        disabled={pending}
        className="rounded-lg border border-black/10 bg-white px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface disabled:opacity-50"
      >
        Jetzt synchronisieren
      </button>
      <RowMessage state={state} />
    </form>
  );
}

/**
 * The mailbox of one employee, when it is not the login address. Empty and saved
 * clears it again. The key is set from the stored value, so the field starts
 * from what is saved after a save.
 */
export function MailboxOverrideForm({ userId, mailbox }: { userId: string; mailbox: string | null }) {
  const [state, action, pending] = useActionState<AutoReplyAdminState, FormData>(saveMailboxOverrideAction, {});
  const [value, setValue] = React.useState(mailbox ?? "");
  const id = `mailbox-${userId}`;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="userId" value={userId} />
      <label htmlFor={id} className="sr-only">
        Postfach-Adresse
      </label>
      <Input
        id={id}
        name="mailbox"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Anmeldeadresse"
        maxLength={320}
        autoComplete="off"
        spellCheck={false}
        className="h-8 w-56 text-xs"
      />
      <button
        type="submit"
        disabled={pending}
        className="rounded-lg border border-black/10 bg-white px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface disabled:opacity-50"
      >
        Postfach speichern
      </button>
      <RowMessage state={state} />
    </form>
  );
}
