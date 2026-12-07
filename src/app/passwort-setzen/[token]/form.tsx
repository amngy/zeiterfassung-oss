"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { setPasswordAction, type SetPasswordState } from "./actions";

export function SetPasswordForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<SetPasswordState | undefined, FormData>(setPasswordAction, undefined);

  if (state?.done) {
    return (
      <div className="space-y-5">
        <p role="status" className="rounded-xl border border-lime/30 bg-lime/10 px-3 py-2 text-sm text-ink">
          Das Passwort wurde gespeichert. Sie können sich jetzt anmelden.
        </p>
        <Link href="/login" className="text-sm font-medium text-teal underline underline-offset-2">
          Zur Anmeldung
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-5" aria-label="Passwort festlegen">
      <input type="hidden" name="token" value={token} />
      {state?.error && (
        <div role="alert" className="rounded-xl border border-danger/20 bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
          {state.error}
        </div>
      )}
      <Field label="Neues Passwort" htmlFor="newPassword" required hint="mind. 10 Zeichen, Buchstaben + Ziffern">
        <Input id="newPassword" name="newPassword" type="password" autoComplete="new-password" required />
      </Field>
      <Field label="Passwort wiederholen" htmlFor="confirmPassword" required>
        <Input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" required />
      </Field>
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? "Wird gespeichert…" : "Passwort speichern"}
      </Button>
    </form>
  );
}
