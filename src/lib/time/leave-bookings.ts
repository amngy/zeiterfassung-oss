// Per-year leave bookings: what moves a year's leave account besides the
// entitlement and the days taken. One-off days live here, never in the
// contract value — an extra day for 2026 must not quietly reappear in 2027.

export type LeaveBookingKind = "CARRY_OVER" | "BONUS" | "REDUCTION" | "PAYOUT" | "FORFEIT" | "CORRECTION";

export const LEAVE_BOOKING_LABEL: Record<LeaveBookingKind, string> = {
  CARRY_OVER: "Übertrag aus dem Vorjahr",
  BONUS: "Zusätzliche Tage",
  REDUCTION: "Kürzung",
  PAYOUT: "Abgeltung (Auszahlung)",
  FORFEIT: "Verfall",
  CORRECTION: "Korrektur",
};

/** What each kind is for, shown in the booking form. */
export const LEAVE_BOOKING_HINT: Record<LeaveBookingKind, string> = {
  CARRY_OVER: "Resturlaub aus dem Vorjahr. Wird beim Jahresabschluss automatisch gebucht.",
  BONUS: "Einmalig zusätzliche Tage für dieses Jahr, z. B. Kulanz, Jubiläum, Ausgleich.",
  REDUCTION:
    "Kürzung des Anspruchs, z. B. um 1/12 je vollem Monat Elternzeit (§17 BEEG, Erklärung nötig) oder für unbezahlten Sonderurlaub.",
  PAYOUT: "Nicht genommener Urlaub wird bei Austritt ausbezahlt (§7 Abs. 4 BUrlG).",
  FORFEIT:
    "Verfall von Resturlaub nach dem Stichtag — nur, wenn die Person rechtzeitig und konkret auf den Verfall hingewiesen wurde.",
  CORRECTION: "Korrektur in beide Richtungen: −1,5 zieht ab, 2 schreibt gut.",
};

/** What an admin can book by hand (the carry-over comes from the Jahresabschluss). */
export const MANUAL_LEAVE_KINDS = ["BONUS", "REDUCTION", "PAYOUT", "FORFEIT", "CORRECTION", "CARRY_OVER"] as const;

/**
 * The signed days stored for a booking. Bonus and carry-over always add;
 * reduction, payout and forfeiture always subtract, whatever sign was typed;
 * a correction keeps its sign. Half-day granularity, like the leave account.
 */
export function signedLeaveDays(kind: LeaveBookingKind, days: number): number {
  const d = Math.round(Math.abs(days) * 2) / 2;
  if (kind === "CORRECTION") return days < 0 ? -d : d;
  return kind === "BONUS" || kind === "CARRY_OVER" ? d : -d;
}
