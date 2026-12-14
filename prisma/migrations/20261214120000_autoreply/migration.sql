-- Automatic out-of-office reply and mail forwarding during leave (#93): the
-- forwarding choice per absence, the employee's profile and what the app last
-- wrote into each mailbox (a fingerprint, never message text).

-- CreateEnum
CREATE TYPE "AutoReplyStateKind" AS ENUM ('SCHEDULED', 'ACTIVE', 'MANUAL', 'CLEARED', 'ERROR');

-- AlterTable
ALTER TABLE "Absence" ADD COLUMN     "forwardMail" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AutoReplyProfile" (
    "userId" TEXT NOT NULL,
    "enabled" BOOLEAN,
    "language" TEXT,
    "substituteNote" TEXT,
    "externalAudience" TEXT,
    "mailboxOverride" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutoReplyProfile_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AutoReplyState" (
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "mailbox" TEXT NOT NULL,
    "startUtc" TIMESTAMP(3),
    "endUtc" TIMESTAMP(3),
    "fingerprint" TEXT,
    "state" "AutoReplyStateKind" NOT NULL DEFAULT 'CLEARED',
    "forwardRuleId" TEXT,
    "forwardTo" TEXT,
    "forwardCreatedAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutoReplyState_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "AutoReplyState_state_idx" ON "AutoReplyState"("state");

-- AddForeignKey
ALTER TABLE "AutoReplyProfile" ADD CONSTRAINT "AutoReplyProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutoReplyState" ADD CONSTRAINT "AutoReplyState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
