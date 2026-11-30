// Date-effective values: settings that rate recorded time, and a person's own
// rating settings, are kept as versions with the day they take effect. The
// version in force on a day is the one with the newest effectiveFrom on or
// before it — exactly how work schedules already behave — so a change applies
// from its date onwards and the past keeps being rated as it was.

export interface Versioned<T> {
  /** First day the value applies, "YYYY-MM-DD". */
  effectiveFrom: string;
  value: T;
}

/** The value in force on `dayKey`, or undefined before the first version. */
export function versionOn<T>(versions: readonly Versioned<T>[], dayKey: string): T | undefined {
  let best: Versioned<T> | undefined;
  for (const v of versions) {
    if (v.effectiveFrom <= dayKey && (!best || v.effectiveFrom > best.effectiveFrom)) best = v;
  }
  return best?.value;
}
