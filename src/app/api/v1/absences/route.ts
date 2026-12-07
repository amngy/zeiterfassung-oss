// Read-only absences API: GET /api/v1/absences?from=YYYY-MM-DD&to=YYYY-MM-DD
// with "Authorization: Bearer <token>" (an API token of an active admin).
// Public for the session proxy (see src/proxy.ts): it brings its own token.
//
// Same filter, merging and labels as the team calendar feed: name, period and
// "abwesend" (or "Urlaub" if the operator allows it). Nothing else.

import { authenticateApi, loadFeedSpells } from "@/lib/access-tokens";
import { bearerToken } from "@/lib/access-token-format";
import { buildApiPayload, validateApiRange } from "@/lib/calendar-feed";
import { getAppSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: Request): Promise<Response> {
  const token = bearerToken(req.headers.get("authorization"));
  if (!token || !(await authenticateApi(token))) {
    return Response.json(
      { error: "Nicht autorisiert." },
      { status: 401, headers: { ...NO_STORE, "WWW-Authenticate": "Bearer" } },
    );
  }

  const params = new URL(req.url).searchParams;
  const range = validateApiRange(params.get("from"), params.get("to"));
  if (!range.ok) return Response.json({ error: range.error }, { status: 400, headers: NO_STORE });

  const { calendarFeed } = await getAppSettings();
  const spells = await loadFeedSpells({ team: true }, range, calendarFeed.labelVacation);
  return Response.json(buildApiPayload(spells, range.from, range.to), { headers: NO_STORE });
}
