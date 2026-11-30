// The kinds of absence and how each one books a day (#21).
//
//   CREDIT     paid time off — the day is topped up to its Soll, like leave
//              (Urlaub, Krankheit, Sonderurlaub, Fortbildung, Dienstreise,
//              Bildungsurlaub, Ehrenamt / Behörde).
//   NO_CREDIT  Freizeitausgleich — the Soll stays and nothing is credited, so
//              the day is drawn from the overtime balance.
//   NO_SOLL    unpaid or suspended employment — the covered share of the Soll
//              is dropped (as on a holiday) and nothing is credited, so the
//              balance is untouched (unbezahlter Urlaub, Elternzeit,
//              Mutterschutz, Kind krank § 45 SGB V, Pflege PflegeZG).

import type { AbsenceKind } from "./types";

export type AbsenceTreatment = "CREDIT" | "NO_CREDIT" | "NO_SOLL";

export const ABSENCE_KINDS = [
  "VACATION",
  "SICK",
  "SPECIAL_LEAVE",
  "TRAINING",
  "BUSINESS_TRIP",
  "TIME_OFF_IN_LIEU",
  "UNPAID_LEAVE",
  "PARENTAL_LEAVE",
  "MATERNITY_PROTECTION",
  "CHILD_SICK",
  "CARE_LEAVE",
  "EDUCATION_LEAVE",
  "CIVIC_DUTY",
] as const satisfies readonly AbsenceKind[];

export const ABSENCE_LABEL: Record<AbsenceKind, string> = {
  VACATION: "Urlaub",
  SICK: "Krank",
  SPECIAL_LEAVE: "Sonderurlaub",
  TRAINING: "Fortbildung",
  BUSINESS_TRIP: "Dienstreise",
  TIME_OFF_IN_LIEU: "Freizeitausgleich",
  UNPAID_LEAVE: "Unbezahlter Urlaub",
  PARENTAL_LEAVE: "Elternzeit",
  MATERNITY_PROTECTION: "Mutterschutz",
  CHILD_SICK: "Kind krank",
  CARE_LEAVE: "Pflege",
  EDUCATION_LEAVE: "Bildungsurlaub",
  CIVIC_DUTY: "Ehrenamt / Behörde",
};

export const ABSENCE_TREATMENT: Record<AbsenceKind, AbsenceTreatment> = {
  VACATION: "CREDIT",
  SICK: "CREDIT",
  SPECIAL_LEAVE: "CREDIT",
  TRAINING: "CREDIT",
  BUSINESS_TRIP: "CREDIT",
  TIME_OFF_IN_LIEU: "NO_CREDIT",
  UNPAID_LEAVE: "NO_SOLL",
  PARENTAL_LEAVE: "NO_SOLL",
  MATERNITY_PROTECTION: "NO_SOLL",
  CHILD_SICK: "NO_SOLL",
  // Short-term care (§2 PflegeZG, up to 10 working days a year) and Pflegezeit
  // are not paid by the employer — the Pflegekasse pays Pflegeunterstützungsgeld.
  CARE_LEAVE: "NO_SOLL",
  // Bildungsurlaub (NRW: AWbG, 5 days a year from 10 employees) is paid.
  EDUCATION_LEAVE: "CREDIT",
  // Feuerwehr, Schöffe, Wahlhelfer, witness summons: released with pay (the
  // employer claims reimbursement where the law provides for it).
  CIVIC_DUTY: "CREDIT",
};

/**
 * Kinds that can be taken in HOURS on a single day instead of whole or half
 * days: a doctor or authority visit that cannot be moved outside work (§616
 * BGB), a court summons, a seminar afternoon. Leave and sickness stay whole
 * days — leave is counted in days, and a sick day already tops up exactly the
 * hours that were missed.
 */
export const HOURLY_KINDS: readonly AbsenceKind[] = ["SPECIAL_LEAVE", "CIVIC_DUTY", "TRAINING"];

/** What each kind is for, shown under the kind in the request forms. */
export const ABSENCE_KIND_HINT: Partial<Record<AbsenceKind, string>> = {
  SPECIAL_LEAVE:
    "Bezahlte Freistellung aus persönlichem Anlass (§616 BGB oder Vertrag), z. B. eigene Hochzeit, Geburt des Kindes, Todesfall in der Familie, unaufschiebbarer Arzttermin — auch stundenweise.",
  CARE_LEAVE:
    "Akute Pflege eines nahen Angehörigen (§2 PflegeZG, bis zu 10 Arbeitstage im Jahr) oder Pflegezeit. Nicht vom Betrieb bezahlt; die Pflegekasse zahlt ggf. Pflegeunterstützungsgeld.",
  EDUCATION_LEAVE:
    "Anerkannte Weiterbildung nach Landesrecht (NRW: AWbG, 5 Tage im Jahr, ab 10 Beschäftigten). Bezahlt, zählt nicht als Urlaub.",
  CIVIC_DUTY:
    "Freiwillige Feuerwehr, THW, Schöffe, Wahlhelfer, Zeugenladung — auch stundenweise.",
  CHILD_SICK: "Betreuung eines kranken Kindes (§45 SGB V). Die Krankenkasse zahlt Kinderkrankengeld.",
};

/** What a request for this kind does to the time account, for form hints. */
export const ABSENCE_EFFECT_TEXT: Record<AbsenceTreatment, string> = {
  CREDIT: "Die Sollzeit des Tages wird gutgeschrieben.",
  NO_CREDIT: "Keine Gutschrift — die Sollzeit wird aus dem Überstundensaldo genommen.",
  NO_SOLL: "Die Sollzeit entfällt; es gibt weder Gutschrift noch Minusstunden.",
};

/**
 * Kinds that are applied for and approved like leave. Sickness is not on the
 * list: it is a fact that is recorded, not a request.
 */
export const REQUESTABLE_KINDS: readonly AbsenceKind[] = ABSENCE_KINDS.filter((k) => k !== "SICK");

export function isAbsenceKind(value: unknown): value is AbsenceKind {
  return typeof value === "string" && (ABSENCE_KINDS as readonly string[]).includes(value);
}

/**
 * Which absence decides a day two of them cover. Suspended employment wins
 * over sickness (no continued pay during Elternzeit or Mutterschutz), and
 * sickness wins over everything else (§ 9 BUrlG: illness during leave).
 */
export function absenceRank(kind: AbsenceKind): number {
  if (ABSENCE_TREATMENT[kind] === "NO_SOLL" && kind !== "CHILD_SICK" && kind !== "CARE_LEAVE") return 3;
  if (kind === "SICK") return 2;
  return 1;
}

/** Sick-type absences, shown in the sickness colour in calendars. */
export function isSicknessKind(kind: AbsenceKind): boolean {
  return kind === "SICK" || kind === "CHILD_SICK";
}
