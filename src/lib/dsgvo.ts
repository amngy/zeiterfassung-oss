// DSGVO / GDPR subject rights.
//  - Art. 15 (Auskunft): export ALL data held about one person as JSON.
//  - Art. 17 (Löschung): anonymise a person rather than hard-delete, because
//    working-time records carry statutory retention duties (ArbZG/MiLoG ≥ 2y,
//    social-insurance ≈ 4y, payroll up to ~10y).
//
// WHAT `anonymizeUser` SCRUBS, all in ONE transaction:
//
//   User                          name, email → placeholders; personnelNumber
//                                 (payroll export) → null; passwordHash → an
//                                 unusable value; birthDate, bundesland and the
//                                 Schwerbehinderung flag/dates → null/false;
//                                 second factor and terminal PIN → cleared,
//                                 recovery codes, access tokens (calendar
//                                 feed, API) and password links deleted; active → false;
//                                 anonymizedAt → now
//   Account (SSO links, #25)      deleted: the IdP subject and address no
//                                 longer resolve to anyone (the sign-in
//                                 history stays in the audit trail)
//   TimeEntry.note                → null
//   ClockEvent.deviceLabel        → null  (channel + time stay)
//   AutoReplyProfile, AutoReplyState  deleted (#93); before that the out-of-office
//                                 reply is switched off and the forwarding rule
//                                 deleted in the mailbox
//   Absence.note                  → null  (sick notes are Art. 9 health data)
//   Absence.substituteUserId      → null where they are the substitute (all
//                                 of them, also past ones); their own
//                                 defaultSubstituteId → null
//   CorrectionRequest.reason      → "[anonymisiert]"  (column is NOT NULL)
//   CorrectionRequest.decisionNote→ null
//   WorkSchedule.note             → null
//   OvertimeBooking.note          → null  (minutes stay)
//   AuditLog, rows ABOUT them     (their User row, entries, absences,
//                                 corrections, schedules, overtime bookings,
//                                 batches, or a payload carrying their id):
//                                 `name`, `email` and every free-text key in
//                                 oldValue/newValue, plus the whole `reason`
//                                 column → "[anonymisiert]". Sick-leave notes
//                                 are COPIED into `reason` (absences.ts), so
//                                 that health data goes with it.
//   AuditLog, rows they ACTED on  describe a COLLEAGUE's record: only stray
//                                 mentions of their own name/e-mail are
//                                 scrubbed, the rest is someone else's history.
//
// WHAT DELIBERATELY SURVIVES, and why:
//   - every AuditLog ROW, with action, targetType, targetId, actorUserId and
//     createdAt. The trail must still prove THAT a change happened and when
//     (GoBD, § 147 AO, ArbZG § 16(2)). The ids now resolve to the anonymisation
//     placeholder, not to a person.
//   - the working-time FACTS (start/end/type/status), absence dates, day counts
//     and entitlement figures: statutory retention beats erasure,
//     Art. 17(3)(b) DSGVO.
//   - free text on OTHER people's records that mentions this person by name is
//     not searchable and is not touched; that needs a manual review.

import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { REDACTED, redactAuditForSubject, writeAudit } from "@/lib/audit";
import { hashPassword } from "@/lib/password";
import { lockClock } from "@/lib/clock";
import { UserError, assertNotLastAdmin, lockAdminGuard } from "@/lib/users";
import { notifySubstituteUnavailable, releaseSubstitute, type ReleasedSubstitution } from "@/lib/substitutes";
import { releaseAutoReply } from "@/lib/autoreply/trigger";

/** Full personal-data export for one subject (Art. 15). JSON-serializable. */
export async function exportUserData(userId: string): Promise<unknown> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { schedules: { orderBy: { effectiveFrom: "asc" } } },
  });
  if (!user) throw new UserError("Konto nicht gefunden.");

  const [timeEntries, clockEvents, corrections, absences, coveredAbsences, overtimeBookings, leaveBookings, leaveReminders, settingVersions, accessTokens, ssoAccounts, notifications, notificationPreferences, autoReplyProfile] = await Promise.all([
    prisma.timeEntry.findMany({ where: { userId }, orderBy: { start: "asc" } }),
    prisma.clockEvent.findMany({
      where: { userId },
      orderBy: { at: "asc" },
      include: { terminal: { select: { label: true } } },
    }),
    prisma.correctionRequest.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
    prisma.absence.findMany({
      where: { userId },
      orderBy: { startDate: "asc" },
      include: { substitute: { select: { name: true } } },
    }),
    // Absences of colleagues this person covers: dates only, no type, no note
    // (the absent person's sick leave is their health data, not this person's).
    prisma.absence.findMany({
      where: { substituteUserId: userId },
      orderBy: { startDate: "asc" },
      select: { startDate: true, endDate: true, status: true },
    }),
    prisma.overtimeBooking.findMany({ where: { userId }, orderBy: [{ day: "asc" }, { createdAt: "asc" }] }),
    prisma.leaveBooking.findMany({ where: { userId }, orderBy: [{ year: "asc" }, { createdAt: "asc" }] }),
    prisma.leaveReminder.findMany({ where: { userId }, orderBy: { year: "asc" } }),
    prisma.userSettingVersion.findMany({ where: { userId }, orderBy: { effectiveFrom: "asc" } }),
    // Calendar feed and API tokens: that they exist and when they were used,
    // never the hash (a credential, like the password hash).
    prisma.accessToken.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: { kind: true, label: true, createdAt: true, lastUsedAt: true },
    }),
    // Linked single sign-on identities (#25): the provider's subject, the
    // address it had at link time, and when the link was made and last used.
    prisma.account.findMany({
      where: { userId },
      orderBy: { linkedAt: "asc" },
      select: { provider: true, subject: true, email: true, linkedAt: true, lastLoginAt: true },
    }),
    // Inbox items (#84): what they were about and when, not the rendered text.
    prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: { kind: true, targetType: true, params: true, createdAt: true, readAt: true, resolvedAt: true, email: true, emailedAt: true },
    }),
    prisma.notificationPreference.findMany({ where: { userId }, orderBy: { kind: "asc" }, select: { kind: true, inApp: true, email: true } }),
    // Out-of-office choices (#93): the profile, not the state (that is technical bookkeeping).
    prisma.autoReplyProfile.findUnique({ where: { userId }, select: { enabled: true, language: true, substituteNote: true, externalAudience: true, mailboxOverride: true, updatedAt: true } }),
  ]);

  // Audit entries about this person: actions they performed OR records that are
  // theirs (their User row, their time entries / corrections / absences).
  const targetIds = [
    userId,
    ...timeEntries.map((e) => e.id),
    ...corrections.map((c) => c.id),
    ...absences.map((a) => a.id),
    ...overtimeBookings.map((b) => b.id),
    ...leaveBookings.map((b) => b.id),
  ];
  const auditLog = await prisma.auditLog.findMany({
    where: { OR: [{ actorUserId: userId }, { targetId: { in: targetIds } }] },
    orderBy: { createdAt: "asc" },
  });

  // Strip the password hash, the second-factor secrets and the terminal PIN
  // (they are login credentials, not information about the person); everything
  // else is theirs, the Personalnummer of the payroll export included (`profile`
  // carries every remaining column of the User row).
  const {
    passwordHash: _passwordHash,
    totpSecret: _totpSecret,
    totpPendingSecret: _totpPendingSecret,
    kioskPinHash: _kioskPinHash,
    ...profile
  } = user;

  return {
    exportKind: "DSGVO Art. 15 Auskunft",
    generatedAt: new Date().toISOString(),
    subject: { id: user.id, name: user.name, email: user.email },
    profile,
    workSchedules: user.schedules,
    timeEntries,
    clockEvents,
    correctionRequests: corrections,
    // Each absence carries the substitute's name, `substitute: { name }`.
    absences,
    // Where this person is the substitute: dates and status of the absence only.
    substitutionsForColleagues: coveredAbsences,
    overtimeBookings,
    leaveBookings,
    leaveReminders,
    settingVersions,
    accessTokens,
    ssoAccounts,
    notifications,
    notificationPreferences,
    autoReplyProfile,
    auditLog,
  };
}

/** JSON bytes for a downloadable Art. 15 export. */
export async function exportUserDataBytes(userId: string): Promise<Uint8Array> {
  const data = await exportUserData(userId);
  return new TextEncoder().encode(JSON.stringify(data, null, 2));
}

/**
 * Anonymise a person (Art. 17). See the module header for the exact list of
 * columns that are scrubbed and of facts that deliberately survive, that list
 * is the statement the operator needs for their Verarbeitungsverzeichnis.
 *
 * Everything happens in one transaction: a half-anonymised person (User row
 * scrubbed, audit trail still naming them) would be the worst of both worlds.
 */
export async function anonymizeUser(args: { actorId: string; userId: string }): Promise<void> {
  const { actorId, userId } = args;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    // name/email are read BEFORE the scrub: they are the literals to remove from
    // free text elsewhere in the trail.
    select: { id: true, name: true, email: true, role: true, active: true, anonymizedAt: true },
  });
  if (!user) throw new UserError("Konto nicht gefunden.");
  if (user.anonymizedAt) throw new UserError("Dieses Konto wurde bereits anonymisiert.");
  if (actorId === userId) throw new UserError("Das eigene Konto kann nicht anonymisiert werden.");
  // NOTE: the definitive last-admin guard runs INSIDE the transaction below,
  // behind the same advisory lock setUserActive/updateUserProfile take. Checking
  // here as well only gives a faster, friendlier error before the expensive
  // redaction work, on its own it is a check-then-act race that could leave the
  // installation with zero admins (verified: two concurrent calls both passed).
  if (user.role === "ADMIN") {
    const others = await prisma.user.count({
      where: { role: "ADMIN", active: true, id: { not: userId } },
    });
    if (others === 0) {
      throw new UserError("Das letzte aktive Administrationskonto kann nicht anonymisiert werden.");
    }
  }

  // Clear the mailbox BEFORE the rows go (#93): switch the out-of-office reply
  // off and delete the forwarding rule. The state and the profile are dropped
  // here too. A failing mail system never holds up the anonymisation.
  await releaseAutoReply(userId, actorId, true);

  const shortId = userId.slice(-6);
  const placeholder = `Anonymisiert ${shortId}`;
  const unusableHash = await hashPassword(`disabled-${userId}-${shortId}`);
  let released: ReleasedSubstitution[] = [];

  await prisma.$transaction(
    async (tx: Prisma.TransactionClient) => {
      // First the person's clock lock: a punch already past its session check
      // then either commits before the device labels are cleared below, or
      // waits and finds the account inactive. Never a label written after.
      await lockClock(tx, userId);
      // The definitive last-admin guard: behind the shared advisory lock, with
      // this transaction's own client, so two concurrent removals cannot both pass.
      if (user.role === "ADMIN") {
        await lockAdminGuard(tx);
        await assertNotLastAdmin(tx, userId);
      }

      // Ids of everything that belongs to this person. Audit rows about their
      // working time are keyed by the ENTRY id, not by the user id, so without
      // this collection those rows (and the notes copied into them) are
      // unreachable. `batchId` covers the two batch-level rows, which are
      // targeted by the batch id rather than by any single entry.
      // Sequential, not Promise.all: inside an interactive transaction every
      // statement shares one connection, so there is nothing to win by
      // overlapping them and ordering stays obvious.
      const entries = await tx.timeEntry.findMany({
        where: { userId },
        select: { id: true, batchId: true },
      });
      const absences = await tx.absence.findMany({ where: { userId }, select: { id: true } });
      const corrections = await tx.correctionRequest.findMany({
        where: { userId },
        select: { id: true },
      });
      const schedules = await tx.workSchedule.findMany({ where: { userId }, select: { id: true } });
      const bookings = await tx.overtimeBooking.findMany({ where: { userId }, select: { id: true } });
      const targetIds: string[] = [
        ...entries.map((e: { id: string }) => e.id),
        ...entries
          .map((e: { batchId: string | null }) => e.batchId)
          .filter((b: string | null): b is string => b !== null),
        ...absences.map((a: { id: string }) => a.id),
        ...corrections.map((c: { id: string }) => c.id),
        ...schedules.map((s: { id: string }) => s.id),
        ...bookings.map((b: { id: string }) => b.id),
      ];

      const auditRowsRedacted = await redactAuditForSubject(tx, {
        userId,
        targetIds,
        literals: [user.name, user.email],
      });

      await tx.user.update({
        where: { id: userId },
        data: {
          name: placeholder,
          email: `anonym+${userId}@example.invalid`,
          passwordHash: unusableHash,
          birthDate: null,
          bundesland: null,
          personnelNumber: null,
          isSchwerbehindert: false,
          schwerbehindertFrom: null,
          schwerbehindertTo: null,
          totpSecret: null,
          totpPendingSecret: null,
          totpEnabledAt: null,
          totpLastStep: null,
          totpFailures: 0,
          totpBlockedUntil: null,
          kioskPinHash: null,
          kioskPinFailures: 0,
          kioskPinBlockedUntil: null,
          active: false,
          anonymizedAt: new Date(),
          defaultSubstituteId: null,
        },
      });
      // Nobody keeps this person as their substitute (also past absences, so
      // no link to the placeholder remains), and nobody's standard substitute.
      released = await releaseSubstitute(tx, { userId, actorId, includeEnded: true });
      await tx.recoveryCode.deleteMany({ where: { userId } });
      await tx.accessToken.deleteMany({ where: { userId } });
      // The out-of-office profile (a note, a mailbox) and its state go with the person.
      await tx.autoReplyProfile.deleteMany({ where: { userId } });
      await tx.autoReplyState.deleteMany({ where: { userId } });
      // The SSO links go with the person: their IdP subject must not resolve
      // to this (now placeholder, inactive) account any more.
      const ssoLinks = await tx.account.deleteMany({ where: { userId } });
      await tx.accountToken.deleteMany({ where: { userId } });
      // Their inbox and choices go (#84), and nothing may keep pointing at them
      // as the one who caused it.
      const notifications = await tx.notification.deleteMany({ where: { userId } });
      await tx.notificationPreference.deleteMany({ where: { userId } });
      await tx.notification.updateMany({ where: { actorId: userId }, data: { actorId: null } });

      // Clear the free-text columns that may carry personal data; keep the time
      // facts. CorrectionRequest.reason is NOT NULL, so it gets the marker
      // rather than null, the request still shows that a reason was given.
      const entryNotes = await tx.timeEntry.updateMany({
        where: { userId, note: { not: null } },
        data: { note: null },
      });
      // `correctionReason` is free text an admin typed about this person and is
      // cleared with the note; the correction FACT (who, when) stays on file.
      const absenceNotes = await tx.absence.updateMany({
        where: { userId, OR: [{ note: { not: null } }, { correctionReason: { not: null } }] },
        data: { note: null, correctionReason: null },
      });
      const deviceLabels = await tx.clockEvent.updateMany({
        where: { userId, deviceLabel: { not: null } },
        data: { deviceLabel: null },
      });
      const scheduleNotes = await tx.workSchedule.updateMany({
        where: { userId, note: { not: null } },
        data: { note: null },
      });
      const overtimeNotes = await tx.overtimeBooking.updateMany({
        where: { userId, note: { not: null } },
        data: { note: null },
      });
      await tx.leaveBooking.updateMany({ where: { userId, note: { not: null } }, data: { note: null } });
      const correctionTexts = await tx.correctionRequest.updateMany({
        where: { userId },
        data: { reason: REDACTED, decisionNote: null },
      });

      await writeAudit(tx, {
        actorUserId: actorId,
        action: "user.anonymize",
        targetType: "User",
        targetId: userId,
        // Counts only, this record must not reintroduce any personal data.
        newValue: {
          auditRowsRedacted,
          timeEntryNotesCleared: entryNotes.count,
          absenceNotesCleared: absenceNotes.count,
          workScheduleNotesCleared: scheduleNotes.count,
          clockDeviceLabelsCleared: deviceLabels.count,
          correctionTextsRedacted: correctionTexts.count,
          overtimeNotesCleared: overtimeNotes.count,
          ssoLinksRemoved: ssoLinks.count,
          notificationsRemoved: notifications.count,
        },
        reason: "DSGVO Art. 17: Anonymisierung",
      });
    },
    // The redaction pass touches one row at a time across the whole trail, which
    // can outlast Prisma's 5 s interactive-transaction default on a long history.
    { timeout: 120_000 },
  );

  // After the commit: the colleagues they covered for choose a new substitute.
  notifySubstituteUnavailable(released, actorId);
}
