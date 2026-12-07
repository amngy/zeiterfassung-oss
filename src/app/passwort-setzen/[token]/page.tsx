import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { AuthShell } from "@/components/auth-shell";
import { describeSetupToken } from "@/lib/account-tokens";
import { mailEnabled } from "@/lib/mail/runtime";
import { SetPasswordForm } from "./form";

// The link is a credential: send no Referer from this page (also set as a
// header in next.config.mjs) and keep it out of search indexes.
export const metadata: Metadata = {
  title: "Passwort festlegen",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function SetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const kind = await describeSetupToken(token);

  if (!kind) {
    const mailOn = await mailEnabled();
    return (
      <AuthShell title="Link ungültig">
        <p className="text-sm text-muted">
          Dieser Link ist ungültig, abgelaufen oder wurde bereits verwendet.{" "}
          {mailOn
            ? "Sie können einen neuen Link anfordern."
            : "Bitte wenden Sie sich an Ihre Administration."}
        </p>
        <p className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {mailOn && (
            <Link href="/passwort-vergessen" className="text-teal underline underline-offset-2">
              Neuen Link anfordern
            </Link>
          )}
          <Link href="/login" className="text-teal underline underline-offset-2">
            Zur Anmeldung
          </Link>
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={kind === "INVITE" ? "Willkommen" : "Neues Passwort festlegen"}
      intro={
        kind === "INVITE"
          ? "Legen Sie Ihr Passwort fest, um sich anzumelden."
          : "Legen Sie ein neues Passwort für Ihr Konto fest. Alle bestehenden Anmeldungen werden dabei beendet."
      }
    >
      <SetPasswordForm token={token} />
    </AuthShell>
  );
}
