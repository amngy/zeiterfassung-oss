import { z } from "zod";
import { ABSENCE_KINDS, REQUESTABLE_KINDS } from "@/lib/time/absence-kinds";
import type { AbsenceKind } from "@/lib/time/types";

// All dates arrive as "YYYY-MM-DD" calendar days from <input type="date">; an
// absence is whole calendar days (no instants), so no timezone conversion is
// needed beyond storing them at UTC midnight (the @db.Date convention).
const dayKey = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Ungültiges Datum")
  .refine((s) => {
    const [y, m, d] = s.split("-").map(Number);
    const dt = new Date(Date.UTC(y!, m! - 1, d!));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
  }, "Dieses Datum gibt es nicht");

const note = z.string().trim().max(500, "Höchstens 500 Zeichen").optional();

/**
 * The substitute (Vertretung) picked in a form: an id, or empty for nobody.
 * Whether it is required, and whether the person may cover, is checked by the
 * data layer (@/lib/substitutes), which knows the policy.
 */
export const substituteField = z
  .string()
  .trim()
  .max(64, "Ungültige Vertretung")
  .optional()
  .transform((v) => (v ? v : null));

/** Change (or clear) the substitute of an absence already on file. */
export const substituteChangeSchema = z.object({
  absenceId: z.string().min(1),
  substituteUserId: substituteField,
});

const absenceKind = z.enum(ABSENCE_KINDS, { message: "Bitte eine Art wählen" });
const requestableKind = absenceKind.refine((k: AbsenceKind) => REQUESTABLE_KINDS.includes(k), {
  message: "Diese Abwesenheit wird nicht beantragt",
});

/**
 * Employee requests leave or another requestable absence for a date range,
 * optionally with half-day edges. `type` defaults to vacation.
 */
export const vacationRequestSchema = z
  .object({
    type: requestableKind.default("VACATION"),
    startDate: dayKey,
    endDate: dayKey,
    halfDayStart: z.boolean().default(false),
    halfDayEnd: z.boolean().default(false),
    note,
    substituteUserId: substituteField,
  })
  .refine((v) => v.startDate <= v.endDate, {
    message: "Das Ende darf nicht vor dem Beginn liegen",
    path: ["endDate"],
  })
  // A half-day on both edges only makes sense across distinct days.
  .refine((v) => !(v.startDate === v.endDate && v.halfDayStart && v.halfDayEnd), {
    message: "An einem einzelnen Tag bitte nur einen halben Tag wählen",
    path: ["halfDayEnd"],
  });

export type VacationRequestInput = z.infer<typeof vacationRequestSchema>;

/** Recording sick leave (own or, by an admin, for an employee). */
export const sickRecordSchema = z
  .object({
    startDate: dayKey,
    endDate: dayKey,
    sickNoteOnFile: z.boolean().default(false),
    note,
    substituteUserId: substituteField,
  })
  .refine((v) => v.startDate <= v.endDate, {
    message: "Das Ende darf nicht vor dem Beginn liegen",
    path: ["endDate"],
  });

export type SickRecordInput = z.infer<typeof sickRecordSchema>;

/**
 * Admin corrects an absence that is already on file, e.g. a holiday booked to
 * 06.08. has to end on 30.07. because the person fell ill.
 *
 * The reason is REQUIRED: the audit entry is only as useful as the sentence
 * written here.
 */
export const absenceCorrectionSchema = z
  .object({
    absenceId: z.string().min(1),
    type: absenceKind,
    startDate: dayKey,
    endDate: dayKey,
    halfDayStart: z.boolean().default(false),
    halfDayEnd: z.boolean().default(false),
    sickNoteOnFile: z.boolean().default(false),
    note,
    reason: z
      .string()
      .trim()
      .min(3, "Bitte kurz begründen, warum korrigiert wird")
      .max(500, "Höchstens 500 Zeichen"),
  })
  .refine((v) => v.startDate <= v.endDate, {
    message: "Das Ende darf nicht vor dem Beginn liegen",
    path: ["endDate"],
  })
  .refine((v) => !(v.startDate === v.endDate && v.halfDayStart && v.halfDayEnd), {
    message: "An einem einzelnen Tag bitte nur einen halben Tag wählen",
    path: ["halfDayEnd"],
  });

export type AbsenceCorrectionInput = z.infer<typeof absenceCorrectionSchema>;

/** Admin withdraws an absence that was already in force. */
export const absenceCancelSchema = z.object({
  absenceId: z.string().min(1),
  reason: z
    .string()
    .trim()
    .min(3, "Bitte kurz begründen, warum storniert wird")
    .max(500, "Höchstens 500 Zeichen"),
});

/** Admin decision on a pending absence request. */
export const absenceDecisionSchema = z.object({
  absenceId: z.string().min(1),
  approve: z.boolean(),
});

/** Admin adds a gifted / company holiday (Sonderfrei). */
export const giftedHolidaySchema = z.object({
  date: dayKey,
  name: z.string().trim().min(2, "Bitte einen Namen angeben").max(120),
  fraction: z.enum(["FULL", "HALF"]),
  recurringAnnually: z.boolean().default(false),
});

export type GiftedHolidayInput = z.infer<typeof giftedHolidaySchema>;

/** Admin edits an employee's contractual leave and disability status. */
export const entitlementSchema = z
  .object({
    userId: z.string().min(1),
    // Days at a 5-day week; the app scales them to the person's schedule.
    vacationDaysPerYear: z.coerce.number().min(0).max(365),
    isSchwerbehindert: z.boolean().default(false),
    schwerbehindertFrom: dayKey.optional().or(z.literal("").transform(() => undefined)),
    schwerbehindertTo: dayKey.optional().or(z.literal("").transform(() => undefined)),
  })
  .refine(
    (v) => !(v.schwerbehindertFrom && v.schwerbehindertTo) || v.schwerbehindertFrom <= v.schwerbehindertTo,
    { message: "Das Enddatum darf nicht vor dem Beginn liegen", path: ["schwerbehindertTo"] },
  );

export type EntitlementInput = z.infer<typeof entitlementSchema>;
