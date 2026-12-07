import { NextResponse } from "next/server";
import { bearerMatches } from "@/lib/notify/cron-auth";
import { runCron } from "@/lib/notify/cron";
import { cronSecret } from "@/lib/notify/mail-env";

// The scheduled job of the notification layer (#84): reminders, mail retry and
// the daily digest. Called by a scheduler with `Authorization: Bearer
// $CRON_SECRET` (README › Benachrichtigungen). It is outside the session
// proxy on purpose (src/proxy.ts); the secret is the credential.
//
// Without a CRON_SECRET of at least 32 characters the route does not exist
// (404), so a deployment that never set it exposes nothing.

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store" };

function notFound(): NextResponse {
  return new NextResponse(null, { status: 404, headers: HEADERS });
}

export async function POST(request: Request): Promise<NextResponse> {
  const secret = cronSecret();
  if (!secret) return notFound();
  if (!bearerMatches(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: HEADERS });
  }
  try {
    const result = await runCron();
    return NextResponse.json({ ok: true, ...result }, { headers: HEADERS });
  } catch (e) {
    // Codes only: nothing personal in the log or the response.
    console.error("notify: cron run failed", (e as { code?: string }).code ?? "");
    return NextResponse.json({ error: "failed" }, { status: 500, headers: HEADERS });
  }
}

// Only POST exists: anything else is a 405 from Next, and without a secret
// even that must not reveal the route.
async function other(_request: Request): Promise<NextResponse> {
  return cronSecret() ? new NextResponse(null, { status: 405, headers: { ...HEADERS, Allow: "POST" } }) : notFound();
}
export const GET = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
