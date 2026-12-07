import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { GROUP_LABEL, GROUP_ORDER, kindsInSection, type KindDef, type Preference } from "@/lib/notify/catalogue";
import { cronConfigured, mailOn } from "@/lib/notify/mail-env";
import { preferencesOf } from "@/lib/notify/preferences";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PreferencesForm, type GroupRows } from "./preferences-form";

export const metadata: Metadata = { title: "Benachrichtigungen einstellen" };

function groupRows(kinds: KindDef[], prefs: Map<string, Preference>): GroupRows[] {
  return GROUP_ORDER.map((g) => ({
    key: g,
    label: GROUP_LABEL[g],
    rows: kinds
      .filter((k) => k.group === g)
      .map((k) => {
        const p = prefs.get(k.key) ?? k.defaults;
        return { key: k.key, label: k.label, mandatory: k.mandatory, behaviour: k.behaviour, inApp: p.inApp, email: p.email };
      }),
  })).filter((g) => g.rows.length > 0);
}

export default async function PreferencesPage() {
  const user = await requireUser();
  // The role is the effective one: an admin without a second factor counts as
  // an employee and gets no admin part until it is set up.
  const own = kindsInSection("own", user.role);
  const admin = kindsInSection("admin", user.role);
  const prefs = await preferencesOf(user.id, user.role, [...own, ...admin].map((k) => k.key));
  const mail = await mailOn();
  const digest = cronConfigured();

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

      <section aria-label="Meine Meldungen">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Meine Meldungen</CardTitle>
            <CardDescription>
              {mail
                ? "Was Sie selbst betrifft. Jede Meldung erscheint in der App (Glocke oben rechts) und kann zusätzlich per E-Mail kommen."
                : "Was Sie selbst betrifft. Jede Meldung erscheint in der App (Glocke oben rechts). E-Mail ist auf diesem Server nicht eingerichtet."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PreferencesForm section="own" groups={groupRows(own, prefs)} mailOn={mail} digestOn={digest} bulk={false} />
          </CardContent>
        </Card>
      </section>

      {admin.length > 0 && (
        <section aria-label="Meldungen für die Verwaltung">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Meldungen für die Verwaltung</CardTitle>
              <CardDescription>
                Nur für Administratorinnen und Administratoren: Anträge anderer, Erinnerungen an offene Aufgaben und
                alles, was im Protokoll steht. Mitarbeitende sehen diesen Teil nicht.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <PreferencesForm section="admin" groups={groupRows(admin, prefs)} mailOn={mail} digestOn={digest} bulk />
            </CardContent>
          </Card>
        </section>
      )}
    </div>
  );
}
