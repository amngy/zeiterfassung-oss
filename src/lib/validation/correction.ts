import { z } from "zod";

// A correction proposes new times for an existing WORK entry, or a brand-new
// one (timeEntryId omitted), always together with the break: taken (from–to) or
// not. Times arrive as Europe/Berlin wall-clock strings from
// <input type="datetime-local"> and are converted to instants in the action.
export const correctionFormSchema = z
  .object({
    timeEntryId: z.string().trim().min(1).optional(),
    start: z.string().trim().min(1, "Beginn ist erforderlich"),
    end: z.string().trim().min(1, "Ende ist erforderlich"),
    // Break statement for the corrected work time.
    hasBreak: z.enum(["yes", "no"], { message: "Bitte angeben, ob eine Pause gemacht wurde" }),
    breakStart: z.string().trim().default(""),
    breakEnd: z.string().trim().default(""),
    reason: z
      .string()
      .trim()
      .min(3, "Bitte einen nachvollziehbaren Grund angeben")
      .max(500, "Höchstens 500 Zeichen"),
  })
  .refine((v) => v.start < v.end, {
    message: "Das Ende muss nach dem Beginn liegen",
    path: ["end"],
  })
  .refine((v) => v.hasBreak !== "yes" || (v.breakStart !== "" && v.breakEnd !== ""), {
    message: "Bitte Beginn und Ende der Pause angeben",
    path: ["breakStart"],
  })
  .refine((v) => v.hasBreak !== "yes" || v.breakStart < v.breakEnd, {
    message: "Das Pausenende muss nach dem Pausenbeginn liegen",
    path: ["breakEnd"],
  });

export type CorrectionFormInput = z.infer<typeof correctionFormSchema>;

export const decisionSchema = z.object({
  correctionId: z.string().min(1),
  approve: z.boolean(),
  decisionNote: z.string().trim().max(500).optional(),
});
