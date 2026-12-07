"use client";

import * as React from "react";
import { useActionState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { LEAVE_BOOKING_HINT, LEAVE_BOOKING_LABEL, MANUAL_LEAVE_KINDS, type LeaveBookingKind } from "@/lib/time";
import {
  bookLeaveAction,
  recordLeaveReminderAction,
  reverseLeaveBookingAction,
  updateEntitlementAction,
  type FormState,
} from "./actions";

function Result({ state }: { state: FormState }) {
  if (state.ok) {
    return (
      <p className="flex items-center gap-2 rounded-lg bg-lime/15 px-3 py-2 text-sm font-medium text-lime-dark" role="status">
        <Check className="h-4 w-4" /> {state.message}
      </p>
    );
  }
  if (state.error) {
    return <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{state.error}</p>;
  }
  return null;
}

/** The contract: leave per year at a 5-day week, and Schwerbehinderung. */
export function EntitlementForm({
  userId,
  vacationDaysPerYear,
  scaledHint,
  isSchwerbehindert,
  schwerbehindertFrom,
  schwerbehindertTo,
}: {
  userId: string;
  vacationDaysPerYear: number;
  /** e.g. "= 22,5 Tage bei der 4-Tage-Woche" */
  scaledHint: string;
  isSchwerbehindert: boolean;
  schwerbehindertFrom: string;
  schwerbehindertTo: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateEntitlementAction, {});
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="userId" value={userId} />
      <Field
        label="Urlaub pro Jahr bei 5-Tage-Woche"
        htmlFor="e-days"
        hint={scaledHint}
        info={`So, wie er im Vertrag steht (z. B. 30 Tage bei 5-Tage-Woche). Für eine andere Arbeitswoche rechnet die App selbst um, auch anteilig, wenn sich die Arbeitstage im Jahr ändern. Mindestens 20 Tage (BUrlG §3).`}
        className="max-w-xs"
      >
        <Input
          id="e-days"
          name="vacationDaysPerYear"
          type="number"
          step="any"
          min={0}
          max={365}
          defaultValue={vacationDaysPerYear}
          required
        />
      </Field>
      <label className="flex items-center gap-2.5 text-sm">
        <input
          type="checkbox"
          name="isSchwerbehindert"
          defaultChecked={isSchwerbehindert}
          className="h-4 w-4 rounded-sm border-black/20 accent-lime"
        />
        <span className="text-ink">Schwerbehinderung (GdB ≥ 50): Zusatzurlaub nach §208 SGB IX</span>
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Schwerbehinderung gültig ab" htmlFor="e-sb-from" hint="leer = ab Eintritt">
          <Input id="e-sb-from" name="schwerbehindertFrom" type="date" defaultValue={schwerbehindertFrom} />
        </Field>
        <Field label="gültig bis" htmlFor="e-sb-to" hint="leer = unbefristet">
          <Input id="e-sb-to" name="schwerbehindertTo" type="date" defaultValue={schwerbehindertTo} />
        </Field>
      </div>
      <Result state={state} />
      <Button type="submit" variant="outline" disabled={pending}>
        Anspruch speichern
      </Button>
    </form>
  );
}

/** One-off days for one year: extra days, reductions, payout, forfeiture, carry-over. */
export function LeaveBookingForm({ userId, year }: { userId: string; year: number }) {
  const [state, action, pending] = useActionState<FormState, FormData>(bookLeaveAction, {});
  const [kind, setKind] = React.useState<LeaveBookingKind>("BONUS");
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="userId" value={userId} />
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Art" htmlFor="lb-kind" hint={LEAVE_BOOKING_HINT[kind]} className="sm:col-span-2">
          <Select id="lb-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value as LeaveBookingKind)}>
            {MANUAL_LEAVE_KINDS.map((k) => (
              <option key={k} value={k}>
                {LEAVE_BOOKING_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Jahr" htmlFor="lb-year">
          <Input id="lb-year" name="year" type="number" min={2000} max={2100} defaultValue={year} required />
        </Field>
        <Field label="Tage" htmlFor="lb-days" hint="halbe Tage möglich">
          <Input id="lb-days" name="days" inputMode="decimal" placeholder="z. B. 2" required />
        </Field>
      </div>
      <Field label="Begründung" htmlFor="lb-note">
        <Input id="lb-note" name="note" maxLength={500} required placeholder="z. B. 10 Jahre Betriebszugehörigkeit" />
      </Field>
      <Result state={state} />
      <Button type="submit" variant="outline" disabled={pending}>
        Urlaub buchen
      </Button>
    </form>
  );
}

export function ReverseLeaveBookingForm({ userId, bookingId }: { userId: string; bookingId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(reverseLeaveBookingAction, {});
  if (state.ok) return <Result state={state} />;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-danger">Stornieren</summary>
      <form action={action} className="mt-2 flex flex-wrap items-center gap-2">
        <input type="hidden" name="userId" value={userId} />
        <input type="hidden" name="bookingId" value={bookingId} />
        <label htmlFor={`ls-${bookingId}`} className="sr-only">
          Grund für das Storno
        </label>
        <Input id={`ls-${bookingId}`} name="note" maxLength={500} required placeholder="Grund" className="max-w-[14rem]" />
        <Button type="submit" variant="outline" size="sm" disabled={pending}>
          Storno buchen
        </Button>
        <Result state={state} />
      </form>
    </details>
  );
}

/**
 * The statutory notice to take this year's leave (BAG 9 AZR 541/15): recorded
 * per year, with the letter as a PDF to hand over or send.
 */
export function LeaveReminderForm({
  userId,
  year,
  givenOn,
  pdfHref,
}: {
  userId: string;
  year: number;
  /** "15.10.2026" when this year's notice was already given. */
  givenOn: string | null;
  pdfHref: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(recordLeaveReminderAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3 text-sm">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="year" value={year} />
      {givenOn ? (
        <>
          <span className="text-ink">
            Hinweis {year} erteilt am {givenOn} ·{" "}
            <a href={pdfHref} className="font-medium text-teal underline underline-offset-2">
              Schreiben (PDF)
            </a>
          </span>
          <Button type="submit" variant="ghost" size="sm" disabled={pending}>
            Mit aktuellem Stand neu erstellen
          </Button>
        </>
      ) : (
        <>
          <span className="text-muted">Hinweis auf den Resturlaub {year} noch nicht erteilt.</span>
          <Button type="submit" variant="outline" size="sm" disabled={pending}>
            Hinweis erstellen
          </Button>
        </>
      )}
      <Result state={state} />
    </form>
  );
}
