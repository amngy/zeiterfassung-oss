// The pure rules of the substitute (Vertretung) on an absence: the admin
// policy, whether a choice is required, and whether a chosen person may cover.
// No database and no environment, so every rule is unit tested. The data layer
// (@/lib/substitutes) loads the facts and applies these functions.

import type { AbsenceKind } from "@/lib/time/types";

/**
 * How the substitute is asked for on a request for VACATION:
 * - "required": a colleague must be named (unless nobody else is eligible);
 * - "optional": the field is offered but may stay empty;
 * - "off": the feature is hidden and no substitute is stored at all.
 * Every other kind (sick leave, Sonderurlaub, admin entries, ...) is optional
 * whenever the feature is not "off".
 */
export type SubstituteMode = "required" | "optional" | "off";

export const SUBSTITUTE_MODES: readonly SubstituteMode[] = ["required", "optional", "off"];

export interface SubstitutePolicy {
  vacation: SubstituteMode;
}

export const DEFAULT_SUBSTITUTE_POLICY: SubstitutePolicy = { vacation: "required" };

/** Reads a stored value back; anything unknown falls back to the default. */
export function normalizeSubstitutePolicy(value: unknown): SubstitutePolicy {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>).vacation : undefined;
  return {
    vacation: (SUBSTITUTE_MODES as readonly unknown[]).includes(v)
      ? (v as SubstituteMode)
      : DEFAULT_SUBSTITUTE_POLICY.vacation,
  };
}

/**
 * What the form and the server ask for on an absence of this kind. A required
 * choice with nobody to choose from (a one-person company) is optional, so
 * leave can still be requested.
 */
export function substituteMode(policy: SubstitutePolicy, type: AbsenceKind, eligibleCount: number): SubstituteMode {
  if (policy.vacation === "off") return "off";
  if (type === "VACATION" && policy.vacation === "required" && eligibleCount > 0) return "required";
  return "optional";
}

/** The facts about a person named as substitute. */
export interface SubstituteCandidate {
  id: string;
  active: boolean;
  anonymized: boolean;
}

export const SUBSTITUTE_REQUIRED_MESSAGE = "Bitte eine Vertretung wählen.";
export const SUBSTITUTE_UNAVAILABLE_MESSAGE = "Die gewählte Vertretung ist nicht verfügbar. Bitte eine andere Person wählen.";
export const SUBSTITUTE_SELF_MESSAGE = "Die Vertretung muss eine andere Person sein.";
export const SUBSTITUTE_OFF_MESSAGE = "Vertretungen sind in den Einstellungen ausgeschaltet.";

/**
 * Checks a choice against the mode. `candidate` is the loaded person (null =
 * no such person); `substituteUserId` null/undefined = nobody chosen.
 * Returns the German message of the first violated rule, or null when fine.
 */
export function substituteError(args: {
  mode: SubstituteMode;
  absentUserId: string;
  substituteUserId: string | null | undefined;
  candidate: SubstituteCandidate | null;
}): string | null {
  const { mode, absentUserId, substituteUserId, candidate } = args;
  if (!substituteUserId) return mode === "required" ? SUBSTITUTE_REQUIRED_MESSAGE : null;
  if (mode === "off") return SUBSTITUTE_OFF_MESSAGE;
  if (substituteUserId === absentUserId) return SUBSTITUTE_SELF_MESSAGE;
  if (!candidate || candidate.id !== substituteUserId || !candidate.active || candidate.anonymized) {
    return SUBSTITUTE_UNAVAILABLE_MESSAGE;
  }
  return null;
}

/** Whether a substitute may still be changed: the absence has not ended (day keys, Berlin). */
export function substituteChangeable(args: { status: string; toKey: string; todayKey: string }): boolean {
  return (args.status === "PENDING" || args.status === "APPROVED") && args.toKey >= args.todayKey;
}

/** What `decideAbsence` does with its optional substitute argument. */
export type SubstituteChange = { kind: "keep" } | { kind: "clear" } | { kind: "set"; userId: string };

/** undefined = keep, null (or empty) = clear, a string = set. */
export function substituteChange(arg: string | null | undefined): SubstituteChange {
  if (arg === undefined) return { kind: "keep" };
  if (arg === null || arg === "") return { kind: "clear" };
  return { kind: "set", userId: arg };
}
