// Calendar feed: GET /api/kalender/<token>.ics
//
// Public on purpose (see src/proxy.ts): calendar clients send neither cookies
// nor headers, so the secret is in the path. The token is looked up by its
// SHA-256 hash (unique index). With 256 random bits guessing one is
// infeasible, so there is no extra throttling. An unknown, malformed or
// wrong-kind token, a deactivated owner: always the same bare 404.
//
// The feed shows name and period only, labelled "abwesend" (or "Urlaub" when
// the operator allows it), never type, note, hours or status.

import { authenticateFeed, currentFeedWindow, loadFeedSpells } from "@/lib/access-tokens";
import { buildIcs } from "@/lib/calendar-feed";
import { getAppSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

export async function GET(_req: Request, ctx: { params: Promise<{ file: string }> }): Promise<Response> {
  const { file } = await ctx.params;
  if (!file.endsWith(".ics")) return notFound();
  const now = new Date();
  const scope = await authenticateFeed(file.slice(0, -".ics".length), now);
  if (!scope) return notFound();

  const { calendarFeed } = await getAppSettings();
  const spells = await loadFeedSpells(scope, currentFeedWindow(now), calendarFeed.labelVacation);
  const body = buildIcs(spells, {
    calendarName: scope.team ? "Abwesenheiten Team" : "Meine Abwesenheiten",
    now,
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    },
  });
}
