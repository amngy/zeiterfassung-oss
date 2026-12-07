"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { requestResetAction, type ForgotState } from "./actions";

export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState<ForgotState | undefined, FormData>(requestResetAction, undefined);

  if (state?.done) {
    return (
      <div className="space-y-5">
        <p role="status" className="rounded-xl border border-lime/30 bg-lime/10 px-3 py-2 text-sm text-ink">
          Wenn zu dieser E-Mail-Adresse ein Konto besteht, haben wir einen Link zum Festlegen eines neuen
          Passworts gesendet. Bitte auch den Spam-Ordner prüfen. Der Link ist 60 Minuten gültig.
        </p>
        <Link href="/login" className="text-sm text-teal underline underline-offset-2">
          Zurück zur Anmeldung
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-5" aria-label="Passwort vergessen">
      {state?.error && (
        <div role="alert" className="rounded-xl border border-danger/20 bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
          {state.error}
        </div>
      )}
      <Field label="E-Mail-Adresse" htmlFor="email" required>
        <Input id="email" name="email" type="email" autoComplete="username" placeholder="name@firma.de" required />
      </Field>
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? "Wird gesendet…" : "Link senden"}
      </Button>
      <p className="text-center">
        <Link href="/login" className="text-sm text-teal underline underline-offset-2">
          Zurück zur Anmeldung
        </Link>
      </p>
    </form>
  );
}
