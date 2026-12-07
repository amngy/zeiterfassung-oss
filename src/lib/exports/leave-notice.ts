import { prisma } from "@/lib/db";
import { getAppSettings } from "@/lib/settings";
import { leaveNoticePdf } from "@/lib/exports/pdf";
import { berlinDayKey, formatDayKey } from "@/lib/time";

/**
 * The take-your-leave notice of one person and year as a PDF, rendered from
 * what was recorded when the notice was given (days frozen then). Null when no
 * notice is on file. Shared by the download route and the notice mail.
 */
export async function leaveNoticeLetter(
  userId: string,
  year: number,
): Promise<{ bytes: Uint8Array; filename: string; userName: string } | null> {
  const [reminder, user, settings] = await Promise.all([
    prisma.leaveReminder.findUnique({ where: { userId_year: { userId, year } } }),
    prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    getAppSettings(),
  ]);
  if (!reminder || !user) return null;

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
  return { bytes, filename: `Urlaubshinweis_${user.name}_${year}.pdf`, userName: user.name };
}
