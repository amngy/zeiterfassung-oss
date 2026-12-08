// Producing the export file: the one place that checks the problems, renders,
// and records who exported what. The route and any later caller go through it.

import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { getAppSettings } from "@/lib/settings";
import { loadPayrollMonth, PayrollExportError } from "./loader";
import { hasPayrollContent, type PayrollProblem } from "./model";
import { getPayrollTarget, payrollSettingsProblems } from "./registry";
import { PayrollRenderError, type PayrollFile } from "./target";

export type PayrollExportResult =
  | { ok: true; file: PayrollFile; employees: number; sha256: string }
  | { ok: false; problems: PayrollProblem[] };

/**
 * Render the month for the chosen target. While any blocking problem exists
 * nothing is rendered. The audit entry is written before the file is handed
 * out, so a file that left the system always has its record.
 */
export async function runPayrollExport(args: {
  monthKey: string;
  actorId: string;
  asOf?: Date;
}): Promise<PayrollExportResult> {
  const asOf = args.asOf ?? new Date();
  const settings = await getAppSettings();
  const target = getPayrollTarget(settings.payrollExport.target);
  const month = await loadPayrollMonth(args.monthKey, asOf);
  if (!target || month.problems.length > 0) {
    return { ok: false, problems: month.problems };
  }
  // The settings are checked again here, whatever the month says.
  const invalid = payrollSettingsProblems(settings.payrollExport);
  if (invalid.length > 0) return { ok: false, problems: invalid.map((message) => ({ message, userId: null })) };

  let file: PayrollFile;
  try {
    file = target.render(month, settings.payrollExport);
  } catch (e) {
    // A value the file must not carry (see the targets): refuse, with the reason.
    if (e instanceof PayrollRenderError) return { ok: false, problems: [{ message: e.message, userId: null }] };
    throw e;
  }
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const employees = month.employees.filter(hasPayrollContent).length;
  await writeAudit(prisma, {
    actorUserId: args.actorId,
    action: "payroll.export",
    targetType: "PayrollExport",
    targetId: args.monthKey,
    newValue: { month: args.monthKey, target: target.id, employees, sha256 },
  });
  return { ok: true, file, employees, sha256 };
}

export { PayrollExportError };
