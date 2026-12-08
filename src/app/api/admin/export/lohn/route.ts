// Payroll export (#20) for the whole company and one month, in the format of the
// payroll program chosen in the settings.
//   GET /api/admin/export/lohn?monat=YYYY-MM          the export file (409 + problem list while blocked)
//   GET /api/admin/export/lohn?datei=ini              the INI layout file of DATEV Lohn und Gehalt

import { requireAdminApi, attachment } from "@/lib/admin-api";
import { getAppSettings } from "@/lib/settings";
import { runPayrollExport } from "@/lib/exports/payroll/export";
import { isMonthKey } from "@/lib/exports/payroll/loader";
import { getPayrollTarget } from "@/lib/exports/payroll/registry";
import { LUG_INI_FILENAME } from "@/lib/exports/payroll/targets/datev-lug";
import type { PayrollFile } from "@/lib/exports/payroll/target";

function download(file: PayrollFile): Response {
  return new Response(file.bytes as BodyInit, {
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": attachment(file.filename),
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(req: Request): Promise<Response> {
  const guard = await requireAdminApi();
  if (guard instanceof Response) return guard;

  const url = new URL(req.url);
  const datei = url.searchParams.get("datei");

  // The static layout file needs no month and leaves no record.
  if (datei !== null) {
    if (datei !== "ini") return new Response("Ungültiger Parameter (datei=ini).", { status: 400 });
    const settings = await getAppSettings();
    const lug = getPayrollTarget("datev-lug");
    const ini = lug?.extraFiles?.(settings.payrollExport).find((f) => f.filename === LUG_INI_FILENAME);
    if (!ini) return new Response("Datei nicht gefunden.", { status: 404 });
    return download(ini);
  }

  const monthKey = url.searchParams.get("monat") ?? "";
  if (!isMonthKey(monthKey)) return new Response("Ungültige Parameter (monat=YYYY-MM).", { status: 400 });

  const result = await runPayrollExport({ monthKey, actorId: guard.adminId });
  if (!result.ok) {
    const body = ["Der Lohnexport ist noch nicht möglich:", ...result.problems.map((p) => `- ${p.message}`)].join("\n");
    return new Response(body, {
      status: 409,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  return download(result.file);
}
