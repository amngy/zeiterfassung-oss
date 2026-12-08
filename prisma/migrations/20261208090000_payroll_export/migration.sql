-- AlterTable
ALTER TABLE "User" ADD COLUMN     "personnelNumber" TEXT,
ADD COLUMN     "paidHourly" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "excludeFromPayrollExport" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "User_personnelNumber_key" ON "User"("personnelNumber");

-- The number is written into delimiter-separated payroll files, so the database
-- refuses anything but letters and digits as a second line of defence.
ALTER TABLE "User" ADD CONSTRAINT "User_personnelNumber_format"
  CHECK ("personnelNumber" IS NULL OR "personnelNumber" ~ '^[A-Za-z0-9]{1,20}$');
