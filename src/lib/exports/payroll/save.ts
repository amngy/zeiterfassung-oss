// Saving the payroll export settings (#20): validated, stored and audited in
// one transaction. Callers (the server action) have already re-checked that the
// user is an admin.

import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { setSetting } from "@/lib/settings";
import type { Prisma } from "@/generated/prisma/client";
import { parsePayrollSettingsInput } from "./input";
import { normalizePayrollExport } from "./settings";

export type SavePayrollSettingsResult = { ok: true } | { ok: false; errors: string[] };

/** Validate `input` (the settings object as the form posts it) and store it. */
export async function savePayrollExportSettings(args: {
  actorId: string;
  input: unknown;
}): Promise<SavePayrollSettingsResult> {
  const parsed = parsePayrollSettingsInput(args.input);
  if (!parsed.ok) return parsed;
  await prisma.$transaction(async (tx) => {
    const before = await tx.setting.findUnique({ where: { key: "payrollExport" } });
    await setSetting("payrollExport", parsed.settings, tx);
    await writeAudit(tx, {
      actorUserId: args.actorId,
      action: "settings.payrollExport",
      targetType: "Setting",
      oldValue: before ? (normalizePayrollExport(before.value) as unknown as Prisma.InputJsonObject) : null,
      newValue: parsed.settings as unknown as Prisma.InputJsonObject,
    });
  });
  return { ok: true };
}
