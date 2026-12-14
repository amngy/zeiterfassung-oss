import { z } from "zod";

// One Zod schema per top-level AppSettings key. The admin settings screen submits
// a section at a time; each action parses with the matching schema and persists
// it via setSetting(key, value), so a malformed section can never reach the store.

const num = (min: number, max: number) => z.coerce.number().min(min).max(max);

/** Company-wide parameters (defaults, retention, carry-over cutoff, AU day). */
export const generalSettingsSchema = z.object({
  companyName: z.string().trim().min(1, "Bitte einen Namen angeben").max(120),
  defaultBundesland: z
    .string()
    .trim()
    .regex(/^[A-Z]{2}$/, "Bundesland-Kürzel, z. B. NW"),
  defaultVacationDays: num(0, 365),
  carryOverCutoffMonth: num(1, 12).pipe(z.number().int()),
  carryOverCutoffDay: num(1, 31).pipe(z.number().int()),
  retentionYears: num(2, 30).pipe(z.number().int()),
  auRequiredFromDay: num(1, 14).pipe(z.number().int()),
});

const dayKey = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Bitte ein Datum angeben");

/** The day a change of a rating setting takes effect (date-effective). */
export const effectiveFromSchema = dayKey;

/**
 * A working-time rule profile (ArbZG). The two break thresholds must be in
 * order; everything else is a plain threshold.
 */
const ruleFields = {
  maxHoursPerDay: num(1, 24),
  break1AfterHours: num(0, 24),
  break1Minutes: num(0, 240).pipe(z.number().int()),
  break2AfterHours: num(0, 24),
  break2Minutes: num(0, 240).pipe(z.number().int()),
  minRestHours: num(0, 24),
};
const breakOrder = {
  check: (v: { break1AfterHours: number; break2AfterHours: number }) => v.break1AfterHours <= v.break2AfterHours,
  message: "Die zweite Pausenschwelle muss über der ersten liegen",
};

export const ruleProfileSchema = z
  .object(ruleFields)
  .refine(breakOrder.check, { message: breakOrder.message, path: ["break2AfterHours"] });

/** The JArbSchG profile also has a hard weekly cap (§8: 40 h). */
export const minorRuleProfileSchema = z
  .object({ ...ruleFields, maxHoursPerWeek: num(1, 80) })
  .refine(breakOrder.check, { message: breakOrder.message, path: ["break2AfterHours"] });

/**
 * Pausenautomatik: the break booked when the record does not contain a usable
 * one. Both durations are capped at four hours, a "break" longer than that is
 * a data-entry slip, and one that silently swallowed half a shift would be far
 * harder to notice than a rejected form.
 */
export const breakPolicySchema = z.object({
  enabled: z.boolean().default(false),
  fixedMinutes: num(0, 240).pipe(z.number().int()),
  unfinishedBreakMinutes: num(0, 240).pipe(z.number().int()),
});

/** Governance: self-correction rights and the period lock for employees. */
export const correctionPolicySchema = z.object({
  allowSelfCreate: z.boolean().default(false),
  selfCorrectionRequiresApproval: z.boolean().default(true),
  lockAfterDays: num(0, 3650).pipe(z.number().int()),
});

/** What a punch records about its device. */
export const punchPolicySchema = z.object({
  recordDeviceType: z.boolean().default(false),
  reviewRemoteOvertimeMinutes: num(0, 600).pipe(z.number().int("Bitte ganze Minuten angeben")),
  deviceLabelMonths: num(1, 24).pipe(z.number().int("Bitte ganze Monate angeben")),
});

/** Arbeitszeitkonto limits (#22): warnings only, 0 = none. */
export const overtimeLimitsSchema = z.object({
  capHours: num(0, 2000).pipe(z.number().int("Bitte ganze Stunden angeben")),
  floorHours: num(0, 2000).pipe(z.number().int("Bitte ganze Stunden angeben")),
});

/** Calendar feed and read API (#26): both off unless switched on. */
export const calendarFeedSchema = z.object({
  teamForEmployees: z.boolean().default(false),
  labelVacation: z.boolean().default(false),
});

/** Single sign-on (#25). */
export const ssoPolicySchema = z.object({
  passwordLoginAdminOnly: z.boolean().default(false),
});

/** Reminders and the daily digest (#84). */
export const notificationPolicySchema = z.object({
  openEntryHours: num(1, 48).pipe(z.number().int("Bitte ganze Stunden angeben")),
  overdueDays: num(1, 30).pipe(z.number().int("Bitte ganze Tage angeben")),
  digestHour: num(0, 23).pipe(z.number().int("Bitte eine volle Stunde angeben")),
});

/** Substitute (Vertretung) on leave requests: required, optional or off. */
export const substitutePolicySchema = z.object({
  vacation: z.enum(["required", "optional", "off"], { message: "Bitte eine Möglichkeit wählen" }),
});

export type GeneralSettingsInput = z.infer<typeof generalSettingsSchema>;
export type RuleProfileInput = z.infer<typeof ruleProfileSchema>;
export type BreakPolicyInput = z.infer<typeof breakPolicySchema>;
export type CorrectionPolicyInput = z.infer<typeof correctionPolicySchema>;
