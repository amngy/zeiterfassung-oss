// Which mailbox of the mail system belongs to an employee (#93). Pure.
//
// An admin's `mailboxOverride` always wins (the login address is not the
// mailbox). With Microsoft 365, an employee who signs in through Entra has a
// linked account whose subject is "<tid>:<oid>"; when that tenant is the one
// the app is configured for, the object id is the most stable mailbox id (it
// survives a changed address). Otherwise the account's e-mail address.

import type { AutoReplyProviderKind } from "@/lib/autoreply/types";

export interface LinkedAccount {
  provider: string;
  subject: string;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The object id of an Entra link in `tenantId`, or null. */
export function entraObjectId(accounts: readonly LinkedAccount[], tenantId: string | undefined): string | null {
  if (!tenantId) return null;
  for (const a of accounts) {
    if (a.provider !== "microsoft-entra-id") continue;
    const [tid, oid, ...rest] = a.subject.split(":");
    if (rest.length || !tid || !oid || !GUID.test(oid)) continue;
    if (tid.toLowerCase() === tenantId.toLowerCase()) return oid;
  }
  return null;
}

export function chooseMailbox(args: {
  kind: AutoReplyProviderKind;
  override: string | null;
  email: string;
  accounts: readonly LinkedAccount[];
  /** The tenant the Graph provider is configured for. */
  tenantId?: string;
}): string {
  const override = args.override?.trim();
  if (override) return override;
  if (args.kind === "graph") {
    const oid = entraObjectId(args.accounts, args.tenantId);
    if (oid) return oid;
  }
  return args.email;
}

/** A free-text override from the admin form: an address, or an Entra object id. Null when it is neither. */
export function parseMailboxOverride(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (GUID.test(v)) return v.toLowerCase();
  return /^[^\s@<>/\\]+@[^\s@<>/\\]+\.[^\s@<>/\\]+$/.test(v) && v.length <= 254 ? v : null;
}
