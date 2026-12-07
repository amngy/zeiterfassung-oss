import type { Metadata } from "next";
import { SectionTabs, SETTINGS_TABS } from "@/components/layout/section-tabs";
import { requireAdmin } from "@/lib/session";
import { listApiTokens } from "@/lib/access-tokens";
import { berlinDayKey, formatClock, formatDayKey } from "@/lib/time";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CreateApiTokenForm } from "./token-form";
import { revokeApiTokenAction } from "./actions";

export const metadata: Metadata = { title: "API-Zugänge" };

function when(d: Date | null): string {
  return d ? `${formatDayKey(berlinDayKey(d))}, ${formatClock(d)}` : "noch nie";
}

export default async function AdminApiTokensPage() {
  await requireAdmin();
  const tokens = await listApiTokens();

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-medium tracking-tight text-ink">Einstellungen</h1>
        <SectionTabs tabs={SETTINGS_TABS} active="/admin/api-zugaenge" />
        <p className="text-sm text-muted">
          Lesender Zugriff auf Abwesenheiten für andere Systeme, z. B. ein Intranet. Abgefragt wird mit{" "}
          <code className="text-xs">GET /api/v1/absences?from=JJJJ-MM-TT&amp;to=JJJJ-MM-TT</code> und dem
          Header <code className="text-xs">Authorization: Bearer &lt;Token&gt;</code>. Geliefert werden Name,
          Zeitraum und „abwesend“ (Urlaub nur, wenn in den Einstellungen eingeschaltet), nie Notiz oder Stunden.
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Token erstellen</CardTitle>
          <CardDescription>
            Ein Token gilt, solange Ihr Konto aktiv ist und Verwaltungsrechte hat. Es kann nur lesen.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CreateApiTokenForm />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Vorhandene Token</CardTitle>
          <CardDescription>Widerrufen sperrt den Token sofort.</CardDescription>
        </CardHeader>
        <CardContent>
          {tokens.length === 0 ? (
            <p className="text-sm text-muted">Noch keine Token erstellt.</p>
          ) : (
            <ul className="divide-y divide-black/[0.06]">
              {tokens.map((t) => (
                <li key={t.id} className="flex flex-wrap items-start justify-between gap-3 py-4 first:pt-0 last:pb-0">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-ink">{t.label ?? "Ohne Bezeichnung"}</span>
                      {(!t.user.active || t.user.role !== "ADMIN") && <Badge tone="warning">ohne Wirkung</Badge>}
                    </div>
                    <p className="text-xs text-muted">
                      Erstellt: {when(t.createdAt)} · Zuletzt verwendet: {when(t.lastUsedAt)} · Inhaber: {t.user.name}
                    </p>
                  </div>
                  <form action={revokeApiTokenAction}>
                    <input type="hidden" name="tokenId" value={t.id} />
                    <Button type="submit" variant="ghost" size="sm">
                      Widerrufen
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
