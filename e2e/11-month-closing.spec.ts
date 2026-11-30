import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { EMPLOYEE, STATE, berlinDay } from "./helpers";

// #16 Monatsabschluss: a closed month is read-only for everyone until an admin
// re-opens it with a reason; both steps land in the audit log.

const today = berlinDay(new Date());
const [y, m] = today.slice(0, 7).split("-").map(Number) as [number, number];
const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;

test("an admin closes a month, the person sees it locked, and it is re-opened with a reason", async ({ browser }) => {
  const prisma = new PrismaClient();
  try {
    const anna = await prisma.user.findUniqueOrThrow({ where: { email: EMPLOYEE.email } });
    const since = new Date();

    const adm = await browser.newContext({ storageState: STATE.admin });
    const a = await adm.newPage();
    await a.goto(`/admin/zeiten?user=${anna.id}&monat=${lastMonth}`);
    await a.getByRole("button", { name: `Für ${EMPLOYEE.name} abschließen` }).click();
    await expect(a.getByText("Abgeschlossen am", { exact: false })).toBeVisible();
    await expect(a.getByText(/ist abgeschlossen\. Zum Korrigieren den Monat zuerst wieder öffnen\./)).toBeVisible();

    const emp = await browser.newContext({ storageState: STATE.employee });
    const e = await emp.newPage();
    await e.goto(`/zeiten?view=month&d=${lastMonth}-01`);
    await expect(e.getByText(/ist abgeschlossen\. Änderungen sind erst möglich/)).toBeVisible();

    await a.getByLabel("Grund für das Wiederöffnen").fill("Nachtrag aus der Lohnabrechnung");
    await a.getByRole("button", { name: "Wieder öffnen" }).click();
    await expect(a.getByRole("button", { name: `Für ${EMPLOYEE.name} abschließen` })).toBeVisible();

    await e.reload();
    await expect(e.getByText(/ist abgeschlossen\. Änderungen sind erst möglich/)).toHaveCount(0);

    const audit = await prisma.auditLog.findMany({
      where: { targetId: anna.id, action: { in: ["month.close", "month.reopen"] }, createdAt: { gte: since } },
      orderBy: { createdAt: "asc" },
      select: { action: true, reason: true },
    });
    expect(audit).toEqual([
      { action: "month.close", reason: null },
      { action: "month.reopen", reason: "Nachtrag aus der Lohnabrechnung" },
    ]);
    await adm.close();
    await emp.close();
  } finally {
    await prisma.$disconnect();
  }
});
