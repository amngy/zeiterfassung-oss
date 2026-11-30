"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TrendPoint, TrendSeries, TrendWeek } from "@/lib/stats";
import { MAX_TREND_PEOPLE } from "@/lib/stats-shared";
import { cn } from "@/lib/cn";

// Categorical slots in fixed order (validated: adjacent CVD ΔE ≥ 11.8, normal
// vision ≥ 20.5 on the card surface). A colour belongs to a SLOT, and a person
// keeps their slot while others are added or removed, so nobody is repainted.
const SLOT_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];

const SURFACE = "#F5F7F6";
const GRID = "#e3e7e6";
const BASELINE = "#b9c2c0";
const MUTED = "#6B7A77";
const INK = "#1F2A28";

type Metric = "ist" | "saldo" | "soll" | "abwesenheit";

const METRICS: { key: Metric; label: string; description: string }[] = [
  { key: "ist", label: "Ist", description: "Gearbeitete Stunden je abgeschlossener Woche, nach Pausen." },
  {
    key: "saldo",
    label: "Saldo",
    description:
      "Ist + Abwesenheit − Soll, aufsummiert ab Beginn des Arbeitszeitkontos bzw. dem ersten erfassten Tag bis heute — steigt bei Mehrarbeit, fällt bei Minusstunden.",
  },
  {
    key: "soll",
    label: "Ist vs. Soll",
    description: "Ist + Abwesenheit in Prozent des Solls je abgeschlossener Woche. 100 % heißt: Soll erfüllt.",
  },
  {
    key: "abwesenheit",
    label: "Abwesenheit",
    description:
      "Abwesenheitstage aufsummiert ab dem ersten erfassten Tag (Urlaub, Krankheit, Sonstige); die Aufteilung zeigt der Tooltip.",
  },
];

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

const de = (n: number, digits = 1) =>
  n.toLocaleString("de-DE", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${de(Math.abs(n))}`;
const shortDay = (key: string) => `${key.slice(8, 10)}.${key.slice(5, 7)}.`;
const firstName = (name: string) => {
  const first = name.trim().split(/\s+/)[0] ?? name;
  return first.length > 12 ? `${first.slice(0, 11)}…` : first;
};

function valueOf(metric: Metric, p: TrendPoint | null): number | null {
  if (!p) return null;
  // A week's own figures are only shown once it is over; the running totals
  // (Saldo, Abwesenheit) include today, like the Saldo everywhere else.
  if (p.partial && (metric === "ist" || metric === "soll")) return null;
  switch (metric) {
    case "ist":
      return p.workedH;
    case "saldo":
      return p.balanceCumH;
    case "soll":
      return p.expectedH > 0 ? Math.round(((p.workedH + p.absenceH) / p.expectedH) * 100) : null;
    case "abwesenheit":
      return p.absenceCumDays;
  }
}

function formatValue(metric: Metric, v: number): string {
  switch (metric) {
    case "ist":
      return `${de(v)} h`;
    case "saldo":
      return `${signed(v)} h`;
    case "soll":
      return `${de(v, 0)} %`;
    case "abwesenheit":
      return `${de(v)} ${v === 1 ? "Tag" : "Tage"}`;
  }
}

/** The small grey line under a tooltip value: where the number comes from. */
function detailOf(metric: Metric, p: TrendPoint): string | null {
  if (metric === "soll") return `${de(p.workedH + p.absenceH)} von ${de(p.expectedH)} h`;
  if (metric === "saldo") return `diese Woche ${signed(p.workedH + p.absenceH - p.expectedH)} h`;
  if (metric === "abwesenheit") {
    const { vacation, sick, other } = p.absenceDays;
    const parts = [
      vacation ? `Urlaub ${de(vacation)}` : null,
      sick ? `Krank ${de(sick)}` : null,
      other ? `Sonstige ${de(other)}` : null,
    ].filter(Boolean);
    return parts.length ? `diese Woche: ${parts.join(" · ")}` : null;
  }
  return null;
}

/** Clean axis bounds and ticks (1/2/2.5/5 × 10ⁿ steps) that include `must`. */
function niceScale(values: number[], must: number[]): { lo: number; hi: number; ticks: number[] } {
  const all = [...values, ...must];
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  if (lo === hi) hi = lo + 1;
  const raw = (hi - lo) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * pow >= raw) ?? 10) * pow;
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Math.round(t * 100) / 100);
  return { lo, hi, ticks };
}

// Fixed geometry, so line-end labels can be checked for collisions up front.
const HEIGHT = 300;
const MARGIN_TOP = 12;
const X_AXIS_HEIGHT = 24;
const PLOT_HEIGHT = HEIGHT - MARGIN_TOP - X_AXIS_HEIGHT;
const LABEL_GAP_PX = 14;
/** Below this chart width the name labels would crowd the plot; the chips name the lines. */
const MIN_WIDTH_FOR_LABELS = 520;

interface Row {
  week: number;
  [userId: string]: number | null;
}

export function TrendsSection({
  people,
  slots,
  year,
  currentYear,
  weeks,
  series,
}: {
  /** Everyone who can be shown (active, recorded). */
  people: { id: string; name: string }[];
  /** Selected person ids by colour slot; null = free slot. */
  slots: (string | null)[];
  year: number;
  currentYear: number;
  weeks: TrendWeek[];
  series: TrendSeries[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [metric, setMetric] = useState<Metric>("ist");
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const slotOf = useMemo(() => new Map(slots.flatMap((id, i) => (id ? [[id, i] as const] : []))), [slots]);
  const selectedCount = slotOf.size;
  const shown = series.filter((s) => slotOf.has(s.userId));
  const colorOf = (id: string) => SLOT_COLORS[slotOf.get(id) ?? 0] ?? SLOT_COLORS[0]!;

  function hrefWith(changes: Record<string, string>): string {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) next.set(k, v);
    return `${pathname}?${next.toString()}`;
  }

  function toggle(id: string) {
    const next = [...slots];
    const at = next.indexOf(id);
    if (at >= 0) next[at] = null;
    else {
      const free = next.indexOf(null);
      if (free >= 0) next[free] = id;
      else if (next.length < MAX_TREND_PEOPLE) next.push(id);
      else return;
    }
    while (next.length > 0 && next[next.length - 1] === null) next.pop();
    startTransition(() => {
      router.replace(hrefWith({ personen: next.map((x) => x ?? "").join(",") }), { scroll: false });
    });
  }

  const rows: Row[] = useMemo(
    () =>
      weeks.map((w, i) => {
        const row: Row = { week: w.week };
        for (const s of shown) row[s.userId] = valueOf(metric, s.points[i] ?? null);
        return row;
      }),
    [weeks, shown, metric],
  );

  const values = rows.flatMap((r) => shown.map((s) => r[s.userId]).filter((v): v is number => v !== null));
  const must = metric === "soll" ? [0, 100] : [0];
  const scale = niceScale(values.length ? values : [0], must);
  const yTick = (v: number) =>
    metric === "soll" ? `${de(v, 0)} %` : metric === "abwesenheit" ? de(v) : `${v < 0 ? "−" : ""}${de(Math.abs(v))} h`;
  // Wide enough for the longest label ("−1.000 h"), so Recharts never wraps it.
  const yAxisWidth = Math.max(40, 12 + 6.6 * Math.max(...scale.ticks.map((t) => yTick(t).length)));

  // Month ticks: the first week whose Thursday (the ISO anchor) is in a new month.
  const monthOf = (w: TrendWeek) => {
    const [y, m, d] = w.from.split("-").map(Number) as [number, number, number];
    return new Date(Date.UTC(y, m - 1, d + 3)).getUTCMonth();
  };
  const monthTicks = weeks.filter((w, i) => i === 0 || monthOf(w) !== monthOf(weeks[i - 1]!)).map((w) => w.week);
  const monthLabel = new Map(weeks.map((w) => [w.week, MONTHS[monthOf(w)]!]));

  // Name labels at the line ends (2–4 people): skipped where two would collide;
  // the chips above and the tooltip still name every line.
  const endLabels = useMemo(() => {
    const out = new Map<string, number>();
    if (shown.length < 2 || shown.length > 4 || width < MIN_WIDTH_FOR_LABELS) return out;
    const ends = shown
      .map((s) => {
        let idx = -1;
        rows.forEach((r, i) => {
          if (r[s.userId] !== null && r[s.userId] !== undefined) idx = i;
        });
        const v = idx >= 0 ? (rows[idx]![s.userId] as number) : null;
        return { id: s.userId, idx, y: v === null ? null : ((scale.hi - v) / (scale.hi - scale.lo)) * PLOT_HEIGHT };
      })
      .filter((e): e is { id: string; idx: number; y: number } => e.y !== null)
      .sort((a, b) => a.y - b.y);
    let lastY = -Infinity;
    for (const e of ends) {
      if (e.y - lastY >= LABEL_GAP_PX) {
        out.set(e.id, e.idx);
        lastY = e.y;
      }
    }
    return out;
  }, [shown, rows, scale.hi, scale.lo, width]);
  const labelWidth = Math.max(0, ...shown.filter((s) => endLabels.has(s.userId)).map((s) => firstName(s.name).length * 6.6));
  const rightMargin = endLabels.size > 0 ? 12 + labelWidth : 16;

  const active = METRICS.find((m) => m.key === metric)!;
  const firstWeek = weeks[0];
  const lastWeek = weeks[weeks.length - 1];

  return (
    <section id="verlauf" className="space-y-3 scroll-mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-medium tracking-tight text-ink">Verlauf je Person</h2>
          <p className="text-sm text-muted">
            {year} · KW 1–{weeks.length}
            {firstWeek && lastWeek ? ` (${shortDay(firstWeek.from)}${firstWeek.from.slice(0, 4)}–${shortDay(lastWeek.to)}${lastWeek.to.slice(0, 4)})` : ""}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Link
            href={hrefWith({ jahr: String(year - 1) })}
            scroll={false}
            className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink"
            aria-label={`Verlauf ${year - 1}`}
          >
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <span className="min-w-[3rem] text-center font-mono text-sm tabular-nums text-ink">{year}</span>
          {year < currentYear ? (
            <Link
              href={hrefWith({ jahr: String(year + 1) })}
              scroll={false}
              className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink"
              aria-label={`Verlauf ${year + 1}`}
            >
              <ChevronRight className="h-4 w-4" />
            </Link>
          ) : (
            <span className="p-1.5 text-muted/40" aria-hidden>
              <ChevronRight className="h-4 w-4" />
            </span>
          )}
        </div>
      </div>

      {/* Filters: one row above the chart they scope. */}
      <div className="space-y-2">
        <div role="radiogroup" aria-label="Kennzahl" className="inline-flex flex-wrap gap-1 rounded-xl bg-surface p-1">
          {METRICS.map((m) => (
            <button
              key={m.key}
              type="button"
              role="radio"
              aria-checked={metric === m.key}
              onClick={() => setMetric(m.key)}
              className={cn(
                "rounded-lg px-3 py-1 text-sm transition-colors",
                metric === m.key ? "bg-white font-medium text-ink shadow-card" : "text-muted hover:text-ink",
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5" aria-label="Personen">
          {people.map((p) => {
            const on = slotOf.has(p.id);
            const full = !on && selectedCount >= MAX_TREND_PEOPLE;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                disabled={full}
                title={full ? `Höchstens ${MAX_TREND_PEOPLE} Personen gleichzeitig` : undefined}
                onClick={() => toggle(p.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  on ? "border-black/10 bg-white text-ink" : "border-black/[0.06] text-muted hover:text-ink",
                  full && "cursor-not-allowed opacity-50",
                )}
              >
                {on && <span aria-hidden className="h-0.5 w-3 rounded-full" style={{ backgroundColor: colorOf(p.id) }} />}
                {p.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-2xl border border-black/[0.06] bg-surface px-4 py-4 shadow-card">
        <p className="mb-3 text-xs text-muted">{active.description}</p>
        <div ref={frame} className={cn("transition-opacity", pending && "opacity-60")} aria-busy={pending}>
          {shown.length === 0 ? (
            <div className="flex h-40 items-center justify-center text-sm text-muted">
              Personen oben auswählen, um ihren Verlauf zu sehen.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={HEIGHT}>
              <LineChart data={rows} margin={{ top: MARGIN_TOP, right: rightMargin, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis
                  dataKey="week"
                  type="category"
                  ticks={monthTicks}
                  tickFormatter={(w: number) => monthLabel.get(w) ?? ""}
                  tick={{ fontSize: 11, fill: MUTED }}
                  tickLine={false}
                  axisLine={{ stroke: BASELINE }}
                  height={X_AXIS_HEIGHT}
                  interval="preserveStart"
                  minTickGap={6}
                />
                <YAxis
                  domain={[scale.lo, scale.hi]}
                  ticks={scale.ticks}
                  allowDataOverflow
                  tick={{ fontSize: 11, fill: MUTED }}
                  tickLine={false}
                  axisLine={false}
                  width={yAxisWidth}
                  tickFormatter={yTick}
                />
                {metric === "saldo" && <ReferenceLine y={0} stroke={BASELINE} />}
                {metric === "soll" && <ReferenceLine y={100} stroke={BASELINE} />}
                <Tooltip
                  cursor={{ stroke: BASELINE, strokeWidth: 1 }}
                  content={({ active: on, label }) => {
                    if (!on || label === undefined) return null;
                    const i = weeks.findIndex((w) => w.week === Number(label));
                    const w = weeks[i];
                    if (!w) return null;
                    return (
                      <div className="min-w-[11rem] rounded-xl border border-black/[0.06] bg-white px-3 py-2 text-xs shadow-card">
                        <div className="mb-1.5 text-muted">
                          KW {w.week} · {shortDay(w.from)}–{shortDay(w.to)}
                        </div>
                        <ul className="space-y-1.5">
                          {shown.map((s) => {
                            const p = s.points[i] ?? null;
                            const v = valueOf(metric, p);
                            const detail = p ? detailOf(metric, p) : null;
                            return (
                              <li key={s.userId} className="flex items-start gap-2">
                                <span aria-hidden className="mt-[7px] h-0.5 w-3 shrink-0 rounded-full" style={{ backgroundColor: colorOf(s.userId) }} />
                                <span>
                                  <span className="font-semibold tabular-nums text-ink">{v === null ? "—" : formatValue(metric, v)}</span>{" "}
                                  <span className="text-muted">{s.name}</span>
                                  {detail && <span className="block text-muted">{detail}</span>}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    );
                  }}
                />
                {shown.map((s) => (
                  <Line
                    key={s.userId}
                    dataKey={s.userId}
                    name={s.name}
                    type="linear"
                    stroke={colorOf(s.userId)}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 2, stroke: SURFACE }}
                    connectNulls={false}
                    isAnimationActive={false}
                    label={(props: { x?: number | string; y?: number | string; index?: number }) => {
                      const { x, y, index } = props;
                      if (endLabels.get(s.userId) !== index || x === undefined || y === undefined) return <g />;
                      return (
                        <text x={Number(x) + 8} y={Number(y)} dy={4} fontSize={11} fill={INK}>
                          {firstName(s.name)}
                        </text>
                      );
                    }}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
        {shown.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-xs text-muted hover:text-ink">Als Tabelle anzeigen</summary>
            <div className="mt-2 max-h-96 overflow-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-surface">
                  <tr className="border-b border-black/[0.06] text-left text-muted">
                    <th className="py-1.5 pr-3 font-medium">KW</th>
                    <th className="py-1.5 pr-3 font-medium">Zeitraum</th>
                    {shown.map((s) => (
                      <th key={s.userId} className="py-1.5 pr-3 text-right font-medium">
                        {s.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {weeks.map((w, i) =>
                    shown.every((s) => !s.points[i]) ? null : (
                      <tr key={w.week} className="border-b border-black/[0.04] last:border-0">
                        <td className="py-1 pr-3 tabular-nums text-muted">{w.week}</td>
                        <td className="py-1 pr-3 tabular-nums text-muted">
                          {shortDay(w.from)}–{shortDay(w.to)}
                        </td>
                        {shown.map((s) => {
                          const v = valueOf(metric, s.points[i] ?? null);
                          return (
                            <td key={s.userId} className="py-1 pr-3 text-right font-mono tabular-nums text-ink">
                              {v === null ? "—" : formatValue(metric, v)}
                            </td>
                          );
                        })}
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </div>
    </section>
  );
}
