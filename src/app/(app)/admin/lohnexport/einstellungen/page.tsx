import type { Metadata } from "next";
import { requireAdmin } from "@/lib/session";
import { getAppSettings } from "@/lib/settings";
import { listPayrollTargets } from "@/lib/exports/payroll/registry";
import { SectionTabs, LOHNEXPORT_TABS } from "@/components/layout/section-tabs";
import { PayrollSettingsForm, type PayrollTargetView } from "./payroll-settings-form";

export const metadata: Metadata = { title: "Lohnexport-Einstellungen" };

export default async function LohnexportSettingsPage() {
  await requireAdmin();
  const s = await getAppSettings();
  const targets: PayrollTargetView[] = listPayrollTargets().map((t) => ({
    id: t.id,
    label: t.label,
    description: t.description,
    notes: t.notes,
    fields: t.fields,
  }));

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-medium tracking-tight text-ink">Lohnexport</h1>
        <SectionTabs tabs={LOHNEXPORT_TABS} active="/admin/lohnexport/einstellungen" />
      </header>

      <p className="text-sm text-muted">
        Welches Lohnprogramm die Datei bekommt und wie die Lohnarten und Abwesenheiten darin heißen. Der Export
        selbst steht unter Lohnexport.
      </p>

      <PayrollSettingsForm settings={s.payrollExport} targets={targets} />
    </div>
  );
}
