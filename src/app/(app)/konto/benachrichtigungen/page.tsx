import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { GROUP_LABEL, GROUP_ORDER, kindsFor } from "@/lib/notify/catalogue";
import { cronConfigured, mailOn } from "@/lib/notify/mail-env";
import { preferencesOf } from "@/lib/notify/preferences";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PreferencesForm, type GroupRows } from "./preferences-form";

export const metadata: Metadata = { title: "Benachrichtigungen einstellen" };

export default async function PreferencesPage() {
  const user = await requireUser();
  const kinds = kindsFor(user.role);
  const prefs = await preferencesOf(user.id, user.role, kinds.map((k) => k.key));
  const mail = await mailOn();

  const groups: GroupRows[] = GROUP_ORDER.map((g) => ({
    key: g,
    label: GROUP_LABEL[g],
    rows: kinds
      .filter((k) => k.group === g)
      .map((k) => {
        const p = prefs.get(k.key) ?? k.defaults;
        return {
          key: k.key,
          label: k.label,
          mandatory: k.mandatory,
          behaviour: k.behaviour,
          inApp: p.inApp,
          email: p.email,
        };
      }),
  })).filter((g) => g.rows.length > 0);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-medium tracking-tight text-ink">Benachrichtigungen einstellen</h1>
        <p className="text-sm text-muted">
          <Link href="/konto" className="font-medium text-teal underline underline-offset-2">
            Mein Konto
          </Link>
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Worüber möchten Sie informiert werden?</CardTitle>
          <CardDescription>
            {mail
              ? "Jede Meldung erscheint in der App (Glocke oben rechts) und kann zusätzlich per E-Mail kommen."
              : "Jede Meldung erscheint in der App (Glocke oben rechts). E-Mail ist auf diesem Server nicht eingerichtet."}
            {user.role === "ADMIN" &&
              " Als Administration können Sie außerdem Meldungen über das Geschehen im Betrieb abonnieren."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PreferencesForm groups={groups} mailOn={mail} digestOn={cronConfigured()} bulk={user.role === "ADMIN"} />
        </CardContent>
      </Card>
    </div>
  );
}
