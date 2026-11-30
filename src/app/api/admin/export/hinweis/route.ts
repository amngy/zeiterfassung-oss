// The take-your-leave notice of one person and year, as a PDF letter.
//   GET /api/admin/export/hinweis?user=<id>&jahr=YYYY
// Renders what was recorded when the notice was given (days frozen then).

import { requireAdminApi, attachment } from "@/lib/admin-api";
import { prisma } from "@/lib/db";
import { getAppSettings } from "@/lib/settings";
import { leaveNoticePdf } from "@/lib/exports/pdf";
import { berlinDayKey, formatDayKey } from "@/lib/time";

export async function GET(req: Request): Promise<Response> {
  const guard = await requireAdminApi();
  if (guard instanceof Response) return guard;

  const url = new URL(req.url);
  const userId = url.searchParams.get("user") ?? "";
  const year = Number(url.searchParams.get("jahr"));
  if (!userId || !Number.isInteger(year)) {
    return new Response("Ungültige Parameter (user, jahr).", { status: 400 });
  }

  const [reminder, user, settings] = await Promise.all([
    prisma.leaveReminder.findUnique({ where: { userId_year: { userId, year } } }),
    prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    getAppSettings(),
  ]);
  if (!reminder || !user) return new Response("Für dieses Jahr ist kein Hinweis vermerkt.", { status: 404 });

  const p2 = (n: number) => String(n).padStart(2, "0");
  const bytes = await leaveNoticePdf({
    companyName: settings.companyName,
    name: user.name,
    year,
    days: reminder.days ?? 0,
    carryOverDays: reminder.carryOverDays ?? 0,
    cutoffLabel: `${p2(settings.carryOverCutoffDay)}.${p2(settings.carryOverCutoffMonth)}.`,
    dateLabel: formatDayKey(berlinDayKey(reminder.sentAt)).slice(4),
  });
  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": attachment(`Urlaubshinweis_${user.name}_${year}.pdf`),
    },
  });
}
