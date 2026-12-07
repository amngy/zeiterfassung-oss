// The take-your-leave notice of one person and year, as a PDF letter.
//   GET /api/admin/export/hinweis?user=<id>&jahr=YYYY
// Renders what was recorded when the notice was given (days frozen then).

import { requireAdminApi, attachment } from "@/lib/admin-api";
import { leaveNoticeLetter } from "@/lib/exports/leave-notice";

export async function GET(req: Request): Promise<Response> {
  const guard = await requireAdminApi();
  if (guard instanceof Response) return guard;

  const url = new URL(req.url);
  const userId = url.searchParams.get("user") ?? "";
  const year = Number(url.searchParams.get("jahr"));
  if (!userId || !Number.isInteger(year)) {
    return new Response("Ungültige Parameter (user, jahr).", { status: 400 });
  }

  const letter = await leaveNoticeLetter(userId, year);
  if (!letter) return new Response("Für dieses Jahr ist kein Hinweis vermerkt.", { status: 404 });

  return new Response(letter.bytes as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": attachment(letter.filename),
    },
  });
}
