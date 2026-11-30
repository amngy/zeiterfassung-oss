-- Date-effective rating rules, the "no break" statement on a corrected shift,
-- and one take-your-leave notice per person and year.

-- A WORK entry whose shift was confirmed to have had no break. The
-- Pausenautomatik deducts nothing for it; the §4 ArbZG warning stays.
ALTER TABLE "TimeEntry" ADD COLUMN "noBreak" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "SettingVersion" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "value" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SettingVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserSettingVersion" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "value" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserSettingVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveReminder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "days" DOUBLE PRECISION,
    "carryOverDays" DOUBLE PRECISION,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentById" TEXT,

    CONSTRAINT "LeaveReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SettingVersion_key_effectiveFrom_key" ON "SettingVersion"("key", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "UserSettingVersion_userId_key_effectiveFrom_key" ON "UserSettingVersion"("userId", "key", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveReminder_userId_year_key" ON "LeaveReminder"("userId", "year");

-- AddForeignKey
ALTER TABLE "UserSettingVersion" ADD CONSTRAINT "UserSettingVersion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveReminder" ADD CONSTRAINT "LeaveReminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Carry today's values over ───────────────────────────────────────────────
-- The settings in force now become the first version, valid from the start, so
-- every past day keeps being rated exactly as before. Fields the app no longer
-- has are dropped on the way: the weekly cap mode (the ArbZG reform is a draft),
-- the "Verstoß" label switch and the unused averaging target. The weekly
-- maximum stays only for minors, where JArbSchG §8 sets 40 h.
INSERT INTO "SettingVersion" ("id", "key", "effectiveFrom", "value")
SELECT
    'sv-' || "key",
    "key",
    DATE '2000-01-01',
    CASE "key"
        WHEN 'ruleProfile' THEN "value" - 'capMode' - 'blockOnViolation' - 'standardHoursPerDay' - 'maxHoursPerWeek'
        WHEN 'minorRuleProfile' THEN "value" - 'capMode' - 'blockOnViolation' - 'standardHoursPerDay'
        ELSE "value"
    END
FROM "Setting"
WHERE "key" IN ('breakPolicy', 'ruleProfile', 'minorRuleProfile');

DELETE FROM "Setting" WHERE "key" IN ('breakPolicy', 'ruleProfile', 'minorRuleProfile');

-- Unused since the period lock only ever read lockAfterDays.
UPDATE "Setting" SET "value" = "value" - 'autoLockOnMonthExport' WHERE "key" = 'correctionPolicy';

-- The per-person exemption becomes a version valid from the start.
INSERT INTO "UserSettingVersion" ("id", "userId", "key", "effectiveFrom", "value")
SELECT 'usv-' || "id", "id", 'exemptFromAutoBreak', DATE '2000-01-01', 'true'::jsonb
FROM "User"
WHERE "exemptFromAutoBreak" = true;

ALTER TABLE "User" DROP COLUMN "exemptFromAutoBreak";

-- The single reminder date per person counts as the notice for the year it was
-- given in. VacationYear.reminderSentAt was never written by the app.
INSERT INTO "LeaveReminder" ("id", "userId", "year", "sentAt")
SELECT
    'lr-' || "id",
    "id",
    EXTRACT(YEAR FROM ("carryOverReminderSentAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Berlin')::INTEGER,
    "carryOverReminderSentAt"
FROM "User"
WHERE "carryOverReminderSentAt" IS NOT NULL;

INSERT INTO "LeaveReminder" ("id", "userId", "year", "sentAt")
SELECT 'lr-' || "id", "userId", "year", "reminderSentAt"
FROM "VacationYear"
WHERE "reminderSentAt" IS NOT NULL
ON CONFLICT ("userId", "year") DO NOTHING;

ALTER TABLE "User" DROP COLUMN "carryOverReminderSentAt";

ALTER TABLE "VacationYear" DROP COLUMN "reminderSentAt";

-- ── Leave account ───────────────────────────────────────────────────────────

-- New absence kinds. PostgreSQL 12+ accepts ADD VALUE in a migration as long
-- as the new values are not used in it.
ALTER TYPE "AbsenceType" ADD VALUE 'CARE_LEAVE';
ALTER TYPE "AbsenceType" ADD VALUE 'EDUCATION_LEAVE';
ALTER TYPE "AbsenceType" ADD VALUE 'CIVIC_DUTY';

-- Paid hours on one day instead of a whole/half day (§616 BGB, goodwill).
ALTER TABLE "Absence" ADD COLUMN "hours" DOUBLE PRECISION;

-- CreateEnum
CREATE TYPE "LeaveBookingKind" AS ENUM ('CARRY_OVER', 'BONUS', 'REDUCTION', 'PAYOUT', 'FORFEIT', 'CORRECTION');

-- CreateTable
CREATE TABLE "LeaveBooking" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "kind" "LeaveBookingKind" NOT NULL,
    "days" DOUBLE PRECISION NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversesId" TEXT,

    CONSTRAINT "LeaveBooking_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LeaveBooking_reversesId_key" ON "LeaveBooking"("reversesId");

-- CreateIndex
CREATE INDEX "LeaveBooking_userId_year_idx" ON "LeaveBooking"("userId", "year");

-- AddForeignKey
ALTER TABLE "LeaveBooking" ADD CONSTRAINT "LeaveBooking_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "LeaveBooking"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveBooking" ADD CONSTRAINT "LeaveBooking_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Carry-over and forfeiture become bookings of the year they belong to. A
-- per-year row's carry-over always won over the person's single field.
INSERT INTO "LeaveBooking" ("id", "userId", "year", "kind", "days", "note", "createdById", "createdAt")
SELECT 'lb-co-' || "id", "userId", "year", 'CARRY_OVER', "carryOverDays", 'Übertrag aus dem Vorjahr', "createdById", "createdAt"
FROM "VacationYear"
WHERE "carryOverDays" > 0;

INSERT INTO "LeaveBooking" ("id", "userId", "year", "kind", "days", "note", "createdById", "createdAt")
SELECT 'lb-ff-' || "id", "userId", "year", 'FORFEIT', -"forfeitedDays", 'Verfall', "createdById", "updatedAt"
FROM "VacationYear"
WHERE "forfeitedDays" > 0;

-- The person's single carry-over field meant "into the current year" (and
-- leaked into every later year that had no row of its own).
INSERT INTO "LeaveBooking" ("id", "userId", "year", "kind", "days", "note", "createdAt")
SELECT
    'lb-co-u-' || u."id",
    u."id",
    EXTRACT(YEAR FROM (now() AT TIME ZONE 'Europe/Berlin'))::INTEGER,
    'CARRY_OVER',
    u."vacationCarryOverDays",
    'Übertrag aus dem Vorjahr',
    now()
FROM "User" u
WHERE u."vacationCarryOverDays" > 0
  AND NOT EXISTS (
      SELECT 1 FROM "VacationYear" v
      WHERE v."userId" = u."id"
        AND v."year" = EXTRACT(YEAR FROM (now() AT TIME ZONE 'Europe/Berlin'))::INTEGER
  );

-- Open-year rows only ever carried the carry-over moved above. Closed rows stay
-- as the year-end snapshot.
DELETE FROM "VacationYear" WHERE "closedAt" IS NULL;

ALTER TABLE "VacationYear" DROP COLUMN "carryOverDays";
ALTER TABLE "VacationYear" DROP COLUMN "forfeitedDays";
ALTER TABLE "User" DROP COLUMN "vacationCarryOverDays";

-- Contract entitlement on a 5-day basis. A stored split is the total.
UPDATE "User"
SET "vacationDaysPerYear" = COALESCE("statutoryVacationDays", 0) + COALESCE("additionalVacationDays", 0)
WHERE "statutoryVacationDays" IS NOT NULL OR "additionalVacationDays" IS NOT NULL;

-- Stored values were "already converted to the working week" of the schedule
-- in force on 1 January (or the first schedule). Convert back exactly, so the
-- entitlement the app computes stays the same to the day.
WITH jan1 AS (
    SELECT date_trunc('year', now() AT TIME ZONE 'Europe/Berlin')::date AS d
),
ref AS (
    SELECT DISTINCT ON (s."userId")
        s."userId",
        (s."hoursMon" > 0)::INTEGER + (s."hoursTue" > 0)::INTEGER + (s."hoursWed" > 0)::INTEGER
          + (s."hoursThu" > 0)::INTEGER + (s."hoursFri" > 0)::INTEGER + (s."hoursSat" > 0)::INTEGER
          + (s."hoursSun" > 0)::INTEGER AS wd
    FROM "WorkSchedule" s, jan1
    ORDER BY
        s."userId",
        (s."effectiveFrom" <= jan1.d) DESC,
        CASE WHEN s."effectiveFrom" <= jan1.d THEN s."effectiveFrom" END DESC NULLS LAST,
        s."effectiveFrom" ASC
)
UPDATE "User" u
SET "vacationDaysPerYear" = u."vacationDaysPerYear" * 5.0 / ref.wd
FROM ref
WHERE ref."userId" = u."id" AND ref.wd > 0 AND ref.wd <> 5;

ALTER TABLE "User" DROP COLUMN "statutoryVacationDays";
ALTER TABLE "User" DROP COLUMN "additionalVacationDays";
