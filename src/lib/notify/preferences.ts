// A person's notification preferences (#84). No stored row means the
// catalogue default; the rules (mandatory kinds, admin-only kinds) live in
// `resolvePreference`, so they hold whatever is stored or submitted.

import type { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import {
  EMAIL_MODES,
  kindAllowed,
  kindDef,
  resolvePreference,
  type EmailMode,
  type Preference,
} from "@/lib/notify/catalogue";

/** Choices of several people for one kind, as the rules resolve them. */
export async function effectivePreferences(
  people: { id: string; role: Role }[],
  kind: string,
): Promise<Map<string, Preference>> {
  const def = kindDef(kind);
  const out = new Map<string, Preference>();
  if (!def || people.length === 0) return out;
  const rows = await prisma.notificationPreference.findMany({
    where: { kind, userId: { in: people.map((p) => p.id) } },
    select: { userId: true, inApp: true, email: true },
  });
  const stored = new Map(rows.map((r) => [r.userId, { inApp: r.inApp, email: r.email }]));
  for (const p of people) out.set(p.id, resolvePreference(def, stored.get(p.id), p.role));
  return out;
}

export async function effectivePreference(userId: string, role: Role, kind: string): Promise<Preference> {
  const map = await effectivePreferences([{ id: userId, role }], kind);
  return map.get(userId) ?? { inApp: false, email: "OFF" };
}

/** Every kind's effective choice for one person (the preferences page). */
export async function preferencesOf(userId: string, role: Role, kinds: string[]): Promise<Map<string, Preference>> {
  const rows = await prisma.notificationPreference.findMany({
    where: { userId, kind: { in: kinds } },
    select: { kind: true, inApp: true, email: true },
  });
  const stored = new Map(rows.map((r) => [r.kind, { inApp: r.inApp, email: r.email }]));
  const out = new Map<string, Preference>();
  for (const kind of kinds) {
    const def = kindDef(kind);
    if (def) out.set(kind, resolvePreference(def, stored.get(kind), role));
  }
  return out;
}

export interface PreferenceInput {
  kind: string;
  inApp: boolean;
  email: string;
}

/**
 * Store a person's choices. An unknown kind, a kind their role may not
 * subscribe to and a mandatory kind are skipped, never stored. A choice equal
 * to the default is not stored either, so the default can change later.
 */
export async function savePreferences(userId: string, role: Role, inputs: PreferenceInput[]): Promise<number> {
  let saved = 0;
  for (const input of inputs) {
    const def = kindDef(input.kind);
    if (!def || def.mandatory || !kindAllowed(def, role)) continue;
    if (!(EMAIL_MODES as readonly string[]).includes(input.email)) continue;
    const email = input.email as EmailMode;
    if (input.inApp === def.defaults.inApp && email === def.defaults.email) {
      await prisma.notificationPreference.deleteMany({ where: { userId, kind: def.key } });
    } else {
      await prisma.notificationPreference.upsert({
        where: { userId_kind: { userId, kind: def.key } },
        create: { userId, kind: def.key, inApp: input.inApp, email },
        update: { inApp: input.inApp, email },
      });
    }
    saved += 1;
  }
  return saved;
}
