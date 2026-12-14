// The employee's out-of-office choices (#93): the AutoReplyProfile row. No row
// means "follow the policy". Server only.

import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { parseMailboxOverride } from "@/lib/autoreply/mailbox";
import {
  EMPTY_PROFILE,
  isReplyLanguage,
  narrowerAudience,
  type AutoReplyPolicy,
  type ProfileChoices,
  type ReplyLanguage,
} from "@/lib/autoreply/policy";
import { isExternalAudience, type ExternalAudience } from "@/lib/autoreply/types";

/** Thrown for expected, user-facing problems (German message). */
export class AutoReplyProfileError extends Error {}

export const MAX_NOTE_LENGTH = 200;

function toChoices(row: {
  enabled: boolean | null;
  language: string | null;
  substituteNote: string | null;
  externalAudience: string | null;
  mailboxOverride: string | null;
} | null): ProfileChoices {
  if (!row) return { ...EMPTY_PROFILE };
  return {
    enabled: row.enabled,
    language: isReplyLanguage(row.language) ? row.language : null,
    substituteNote: row.substituteNote?.trim() || null,
    externalAudience: isExternalAudience(row.externalAudience) ? row.externalAudience : null,
    mailboxOverride: row.mailboxOverride?.trim() || null,
  };
}

export async function getProfile(userId: string): Promise<ProfileChoices> {
  return toChoices(await prisma.autoReplyProfile.findUnique({ where: { userId } }));
}

/** What the employee's form posts. `""` means "follow the policy" for language and audience. */
export const profileFormSchema = z.object({
  enabled: z.boolean(),
  language: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v))
    .refine((v) => v === null || isReplyLanguage(v), "Bitte eine Sprache wählen.")
    .transform((v) => v as ReplyLanguage | null),
  externalAudience: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v))
    .refine((v) => v === null || isExternalAudience(v), "Bitte die Empfänger wählen.")
    .transform((v) => v as ExternalAudience | null),
  substituteNote: z
    .string()
    .trim()
    .max(MAX_NOTE_LENGTH, `Höchstens ${MAX_NOTE_LENGTH} Zeichen.`)
    // One line, no control characters: it ends up in a mail.
    .refine((v) => !/[\r\n\0]/.test(v), "Bitte nur eine Zeile ohne Zeilenumbruch.")
    .transform((v) => (v === "" ? null : v)),
});

export type ProfileFormInput = z.input<typeof profileFormSchema>;

/**
 * Save the employee's own choices. The audience may not be wider than the
 * policy allows. Audited with the switches only, never the note. The caller
 * triggers the sync afterwards.
 */
export async function saveOwnProfile(args: {
  userId: string;
  actorId: string;
  policy: Pick<AutoReplyPolicy, "maxExternalAudience">;
  input: z.output<typeof profileFormSchema>;
}): Promise<void> {
  const { userId, actorId, policy, input } = args;
  if (input.externalAudience && narrowerAudience(input.externalAudience, policy.maxExternalAudience) !== input.externalAudience) {
    throw new AutoReplyProfileError("Diese Auswahl ist nach den Einstellungen der Verwaltung nicht erlaubt.");
  }
  const before = await getProfile(userId);
  const data = {
    enabled: input.enabled,
    language: input.language,
    externalAudience: input.externalAudience,
    substituteNote: input.substituteNote,
  };
  await prisma.$transaction(async (tx) => {
    await tx.autoReplyProfile.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    await writeAudit(tx, {
      actorUserId: actorId,
      action: "autoreply.profile",
      targetType: "User",
      targetId: userId,
      oldValue: { enabled: before.enabled, language: before.language, externalAudience: before.externalAudience },
      newValue: { enabled: input.enabled, language: input.language, externalAudience: input.externalAudience, noteSet: input.substituteNote !== null },
    });
  });
}

/** An admin sets (or clears, with an empty value) the mailbox of one employee. */
export async function saveMailboxOverride(args: { userId: string; actorId: string; value: string }): Promise<void> {
  const raw = args.value.trim();
  const value = raw === "" ? null : parseMailboxOverride(raw);
  if (raw !== "" && value === null) {
    throw new AutoReplyProfileError("Bitte eine E-Mail-Adresse oder die Objekt-ID (GUID) des Postfachs angeben.");
  }
  const before = await getProfile(args.userId);
  if (before.mailboxOverride === value) return;
  await prisma.$transaction(async (tx) => {
    await tx.autoReplyProfile.upsert({
      where: { userId: args.userId },
      create: { userId: args.userId, mailboxOverride: value },
      update: { mailboxOverride: value },
    });
    await writeAudit(tx, {
      actorUserId: args.actorId,
      action: "autoreply.profile",
      targetType: "User",
      targetId: args.userId,
      oldValue: { mailboxOverride: before.mailboxOverride !== null },
      newValue: { mailboxOverride: value !== null },
    });
  });
}
