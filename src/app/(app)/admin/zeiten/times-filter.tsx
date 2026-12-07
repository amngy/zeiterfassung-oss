"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

const FIELD = "h-10 rounded-xl border border-black/10 bg-white px-3 text-sm text-ink shadow-xs";

/**
 * Employee + month filter of "Alle Zeiten". Both navigate on selection.
 * The month is an own picker because <input type="month"> is a plain text
 * field in Firefox and Safari.
 */
export function TimesFilter({
  employees,
  selectedId,
  monthKey,
  monthLabel,
}: {
  employees: { id: string; name: string; active: boolean }[];
  selectedId: string;
  /** "YYYY-MM" */
  monthKey: string;
  /** e.g. "Dezember 2026" */
  monthLabel: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(monthKey.slice(0, 4)));
  const box = useRef<HTMLDivElement>(null);

  const go = (user: string, month: string) => router.push(`/admin/zeiten?user=${user}&monat=${month}`);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="admin-zeiten-user" className="text-sm font-medium text-ink">
          Mitarbeiter:in
        </label>
        <select
          id="admin-zeiten-user"
          defaultValue={selectedId}
          onChange={(e) => go(e.target.value, monthKey)}
          className={cn(FIELD, "min-w-56")}
        >
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
              {e.active ? "" : " (inaktiv)"}
            </option>
          ))}
        </select>
      </div>

      <div ref={box} className="relative flex flex-col gap-1.5">
        <span className="text-sm font-medium text-ink">Monat</span>
        <button
          type="button"
          aria-label={`Monat: ${monthLabel}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            setYear(Number(monthKey.slice(0, 4)));
            setOpen((o) => !o);
          }}
          className={cn(FIELD, "inline-flex min-w-44 items-center justify-between gap-2")}
        >
          {monthLabel}
          <CalendarDays className="h-4 w-4 text-muted" />
        </button>

        {open && (
          <div
            role="dialog"
            aria-label="Monat wählen"
            className="absolute left-0 top-full z-20 mt-1 w-56 rounded-xl border border-black/10 bg-white p-3 shadow-lg"
          >
            <div className="mb-2 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setYear(year - 1)}
                aria-label="Vorjahr"
                className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-sm font-medium tabular-nums text-ink" aria-live="polite">
                {year}
              </span>
              <button
                type="button"
                onClick={() => setYear(year + 1)}
                aria-label="Folgejahr"
                className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {MONTHS.map((name, i) => {
                const key = `${year}-${String(i + 1).padStart(2, "0")}`;
                const current = key === monthKey;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={current}
                    onClick={() => {
                      setOpen(false);
                      go(selectedId, key);
                    }}
                    className={cn(
                      "rounded-lg py-2 text-sm",
                      current ? "bg-teal font-medium text-white" : "text-ink hover:bg-surface",
                    )}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
