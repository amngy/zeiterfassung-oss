// The payroll programs the export knows. Adding one: write its module under
// targets/, add its id to PAYROLL_TARGET_IDS (settings.ts) and register it here.

import type { PayrollExportSettings, PayrollFileTargetId, PayrollTargetId } from "./settings";
import { PAYROLL_TARGET_IDS } from "./settings";
import type { PayrollTarget } from "./target";
import { lohnartenCsv } from "./targets/csv";
import { datevLodas } from "./targets/datev-lodas";
import { datevLug } from "./targets/datev-lug";
import { overview } from "./targets/overview";
import { LENIENT_PROFILE, validatePayrollSettings } from "./validate";

const TARGETS: Record<PayrollFileTargetId, PayrollTarget> = {
  "datev-lodas": datevLodas,
  "datev-lug": datevLug,
  csv: lohnartenCsv,
  overview,
};

/** The target for a setting value; null for "none". */
export function getPayrollTarget(id: PayrollTargetId): PayrollTarget | null {
  return id === "none" ? null : TARGETS[id];
}

/** All targets in display order, for the settings screen. */
export function listPayrollTargets(): PayrollTarget[] {
  return PAYROLL_TARGET_IDS.map((id) => TARGETS[id]);
}

/**
 * Why the settings cannot be used, in German: the rules of the chosen target,
 * or only the format rules while no target is chosen. The one function the
 * settings action and the export call.
 */
export function payrollSettingsProblems(settings: PayrollExportSettings): string[] {
  const target = getPayrollTarget(settings.target);
  return target ? target.requirements(settings) : validatePayrollSettings(settings, LENIENT_PROFILE);
}
