import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { AuthShell } from "@/components/auth-shell";
import { mailEnabled } from "@/lib/mail/runtime";
import { ForgotPasswordForm } from "./form";

export const metadata: Metadata = { title: "Passwort vergessen" };

export default async function ForgotPasswordPage() {
  // Whether mail is configured is read at request time (environment or settings).
  await connection();
  if (!(await mailEnabled())) {
    return (
      <AuthShell title="Passwort vergessen">
        <p className="text-sm text-muted">
          Das Zurücksetzen per E-Mail ist hier nicht eingerichtet. Bitte wenden Sie sich an Ihre Administration;
          sie kann ein neues Passwort vergeben.
        </p>
        <p className="mt-5">
          <Link href="/login" className="text-sm text-teal underline underline-offset-2">
            Zurück zur Anmeldung
          </Link>
        </p>
      </AuthShell>
    );
  }
  return (
    <AuthShell
      title="Passwort vergessen"
      intro="Geben Sie Ihre E-Mail-Adresse ein. Wir senden Ihnen einen Link, über den Sie ein neues Passwort festlegen."
    >
      <ForgotPasswordForm />
    </AuthShell>
  );
}
