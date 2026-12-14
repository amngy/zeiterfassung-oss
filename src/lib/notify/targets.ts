// Loads what notifications point at, in a few batched queries, so their text
// can be rendered when shown instead of being frozen at creation.

import { prisma } from "@/lib/db";
import { resolveActors } from "@/lib/audit";
import type { RenderTarget } from "@/lib/notify/catalogue";

export interface TargetRow {
  id: string;
  kind: string;
  targetType: string | null;
  targetId: string | null;
  auditLogId: string | null;
  actorId: string | null;
  /** Read for `absence.substitute` and `autoreply.admin`, which name a person by id. */
  params?: unknown;
}

/** The person an `absence.substitute` or `autoreply.admin` item names, if any. */
function personOf(r: TargetRow): string | null {
  if (r.kind !== "absence.substitute" && r.kind !== "autoreply.admin") return null;
  const p = r.params;
  const id = p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>).person : null;
  return typeof id === "string" ? id : null;
}

/** The render input of each notification, by notification id. */
export async function loadTargets(rows: TargetRow[]): Promise<Map<string, RenderTarget>> {
  const absenceIds = new Set<string>();
  const correctionIds = new Set<string>();
  const auditIds = new Set<string>();
  const actorIds = new Set<string>();
  for (const r of rows) {
    if (r.targetType === "Absence" && r.targetId) absenceIds.add(r.targetId);
    if (r.targetType === "CorrectionRequest" && r.targetId) correctionIds.add(r.targetId);
    if (r.auditLogId) auditIds.add(r.auditLogId);
    if (r.actorId) actorIds.add(r.actorId);
    const person = personOf(r);
    if (person) actorIds.add(person);
  }

  const [absences, corrections, auditRows, actors] = await Promise.all([
    absenceIds.size
      ? prisma.absence.findMany({
          where: { id: { in: [...absenceIds] } },
          select: { id: true, type: true, status: true, startDate: true, endDate: true, hours: true, workingDaysCount: true },
        })
      : [],
    correctionIds.size
      ? prisma.correctionRequest.findMany({
          where: { id: { in: [...correctionIds] } },
          select: {
            id: true,
            status: true,
            proposedType: true,
            proposedStart: true,
            proposedEnd: true,
            decisionNote: true,
          },
        })
      : [],
    auditIds.size ? prisma.auditLog.findMany({ where: { id: { in: [...auditIds] } } }) : [],
    actorIds.size
      ? prisma.user.findMany({ where: { id: { in: [...actorIds] } }, select: { id: true, name: true } })
      : [],
  ]);
  const audits = await resolveActors(auditRows);

  const absenceById = new Map(absences.map((a) => [a.id, a]));
  const correctionById = new Map(corrections.map((c) => [c.id, c]));
  const auditById = new Map(audits.map((a) => [a.id, a]));
  const nameById = new Map(actors.map((u) => [u.id, u.name]));

  const out = new Map<string, RenderTarget>();
  for (const r of rows) {
    const audit = r.auditLogId ? auditById.get(r.auditLogId) : undefined;
    out.set(r.id, {
      absence: r.targetType === "Absence" && r.targetId ? (absenceById.get(r.targetId) ?? null) : undefined,
      correction:
        r.targetType === "CorrectionRequest" && r.targetId ? (correctionById.get(r.targetId) ?? null) : undefined,
      audit: r.auditLogId
        ? audit
          ? { action: audit.action, subjectName: audit.subjectName, targetType: audit.targetType, targetId: audit.targetId }
          : null
        : undefined,
      // An audit row names its actor itself; a deleted user shows no name.
      personName: personOf(r) ? (nameById.get(personOf(r)!) ?? null) : undefined,
      actorName: audit?.actorName ?? (r.actorId ? (nameById.get(r.actorId) ?? null) : null),
    });
  }
  return out;
}
