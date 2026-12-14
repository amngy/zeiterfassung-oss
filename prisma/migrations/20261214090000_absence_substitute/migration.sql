-- Substitute (Vertretung) on absences and a default substitute per employee.
-- Both columns are cleared (SET NULL) if the substitute's row ever disappears;
-- deactivation and anonymisation clear them in the application.

-- AlterTable
ALTER TABLE "Absence" ADD COLUMN     "substituteUserId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "defaultSubstituteId" TEXT;

-- CreateIndex
CREATE INDEX "Absence_substituteUserId_startDate_idx" ON "Absence"("substituteUserId", "startDate");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_defaultSubstituteId_fkey" FOREIGN KEY ("defaultSubstituteId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Absence" ADD CONSTRAINT "Absence_substituteUserId_fkey" FOREIGN KEY ("substituteUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
