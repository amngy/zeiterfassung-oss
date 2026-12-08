import { z } from "zod";
import { passwordPolicy } from "./auth";
import { PERSONNEL_NUMBER, PERSONNEL_NUMBER_MESSAGE } from "@/lib/exports/payroll/validate";

// Calendar day "YYYY-MM-DD" (same convention as the absence validation), with a
// real-date check. Empty string → undefined (an optional date left blank).
const dayKey = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Ungültiges Datum")
  .refine((s) => {
    const [y, m, d] = s.split("-").map(Number);
    const dt = new Date(Date.UTC(y!, m! - 1, d!));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
  }, "Dieses Datum gibt es nicht");

const optionalDay = dayKey.optional().or(z.literal("").transform(() => undefined));

// German federal-state code (NW, BY, …) or blank → no override (company default).
const bundesland = z
  .string()
  .trim()
  .regex(/^[A-Z]{2}$/, "Bundesland-Kürzel, z. B. NW")
  .optional()
  .or(z.literal("").transform(() => undefined));

// Personalnummer of the payroll program: trimmed, 1 to 20 letters or digits and
// nothing else (it is written into delimiter-separated payroll files). Blank →
// none. The form is not "cleaned": anything else is refused.
const personnelNumber = z
  .string()
  .trim()
  .regex(PERSONNEL_NUMBER, PERSONNEL_NUMBER_MESSAGE)
  .optional()
  .or(z.literal("").transform(() => undefined));

const hours = z.coerce.number().min(0, "≥ 0").max(24, "≤ 24");

/** Per-weekday contracted hours (Mon–Sun). Weekly target = their sum. */
export const weekdayHoursSchema = z.object({
  mon: hours,
  tue: hours,
  wed: hours,
  thu: hours,
  fri: hours,
  sat: hours,
  sun: hours,
});

export type WeekdayHoursInput = z.infer<typeof weekdayHoursSchema>;

// Fields shared by create + profile-edit. The leave entitlement has its own
// form on the person's page (setEntitlement); here: identity, region, status.
const profileFields = {
  name: z.string().trim().min(2, "Bitte einen Namen angeben").max(120),
  email: z.email("Ungültige E-Mail-Adresse").transform((s) => s.toLowerCase()),
  role: z.enum(["EMPLOYEE", "ADMIN"]),
  bundesland,
  birthDate: optionalDay,
  employmentStart: optionalDay,
  employmentEnd: optionalDay,
  isMinijob: z.boolean().default(false),
  exemptFromTimeRecording: z.boolean().default(false),
  exemptFromAutoBreak: z.boolean().default(false),
  // Payroll export (#20)
  personnelNumber,
  paidHourly: z.boolean().default(false),
  excludeFromPayrollExport: z.boolean().default(false),
};

function employmentOrder(v: { employmentStart?: string; employmentEnd?: string }): boolean {
  return !(v.employmentStart && v.employmentEnd) || v.employmentStart <= v.employmentEnd;
}

/** Admin creates a new account, including its first work schedule. */
export const createUserSchema = z
  .object({
    ...profileFields,
    // Optional when the account is invited by mail (decided by the action).
    password: passwordPolicy.optional().or(z.literal("").transform(() => undefined)),
    // Contractual leave at a 5-day week (scaled to the schedule by the app).
    vacationDaysPerYear: z.coerce.number().min(0).max(365).default(28),
    schedule: weekdayHoursSchema,
  })
  .refine(employmentOrder, {
    message: "Austritt darf nicht vor dem Eintritt liegen",
    path: ["employmentEnd"],
  });

export type CreateUserInput = z.infer<typeof createUserSchema>;

/** Admin edits an existing account's identity / region / status flags. */
export const updateUserSchema = z
  .object({
    userId: z.string().min(1),
    ...profileFields,
    // The break exemption is date-effective: the day a change applies from.
    exemptFromAutoBreakFrom: optionalDay,
  })
  .refine(employmentOrder, {
    message: "Austritt darf nicht vor dem Eintritt liegen",
    path: ["employmentEnd"],
  });

export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/** Admin sets a (new, effective-dated) work schedule for an employee. */
export const scheduleSchema = z.object({
  userId: z.string().min(1),
  effectiveFrom: dayKey,
  ...weekdayHoursSchema.shape,
});

export type ScheduleInputForm = z.infer<typeof scheduleSchema>;

/** Admin resets an employee's password (e.g. after a forgotten login). */
export const resetPasswordSchema = z.object({
  userId: z.string().min(1),
  password: passwordPolicy,
});

/** Self-service password change (employee or admin changing their own). */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Bitte aktuelles Passwort eingeben"),
    newPassword: passwordPolicy,
    confirmPassword: z.string().min(1),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    message: "Die Passwörter stimmen nicht überein",
    path: ["confirmPassword"],
  });
