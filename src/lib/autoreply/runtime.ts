import {
  envAutoReplySet,
  resolveAutoReplyConfig,
  type AutoReplyConfig,
  type AutoReplyResolution,
} from "@/lib/autoreply/config";
import { createFakeProvider } from "@/lib/autoreply/providers/fake";
import { createGoogleProvider } from "@/lib/autoreply/providers/google";
import { createGraphProvider } from "@/lib/autoreply/providers/graph";
import { openAutoReplySecret, readRawAutoReplyTransport } from "@/lib/autoreply/store";
import type { AutoReplyProvider } from "@/lib/autoreply/types";
import { parseGraphCertificate } from "@/lib/mail/graph-cert";

// The out-of-office settings of this process. The environment is read on every
// call; the database row only in app mode and at most every 30 seconds per
// instance. A save clears the cache of the instance that handled it.

const TTL_MS = 30_000;

let cached: { at: number; value: AutoReplyResolution } | null = null;

async function load(): Promise<AutoReplyResolution> {
  // Environment mode never touches the database: the stored row is not a fallback.
  const stored = envAutoReplySet(process.env) ? null : await readRawAutoReplyTransport();
  return withUsableCertificate(resolveAutoReplyConfig(process.env, stored, openAutoReplySecret));
}

/** A Graph certificate that cannot sign switches the reply off instead of failing on every call. */
function withUsableCertificate(resolution: AutoReplyResolution): AutoReplyResolution {
  const c = resolution.config;
  if (c?.kind !== "graph" || c.credential.type !== "certificate") return resolution;
  if (parseGraphCertificate(c.credential.pem).ok) return resolution;
  return { ...resolution, config: null, problem: "unreadable" };
}

export async function getAutoReplyResolution(): Promise<AutoReplyResolution> {
  if (envAutoReplySet(process.env)) return load();
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const value = await load();
  cached = { at: Date.now(), value };
  return value;
}

/** Forget the cached row, after a save. */
export function clearAutoReplyConfigCache(): void {
  cached = null;
}

/** The provider for a configuration. */
export function providerFor(config: AutoReplyConfig): AutoReplyProvider {
  switch (config.kind) {
    case "graph":
      return createGraphProvider({ kind: "graph", tenantId: config.tenantId, clientId: config.clientId, credential: config.credential });
    case "google":
      return createGoogleProvider({ clientEmail: config.clientEmail, privateKey: config.privateKey });
    case "fake":
      return createFakeProvider();
  }
}

export interface ActiveProvider {
  provider: AutoReplyProvider;
  config: AutoReplyConfig;
}

// One provider object per configuration, so the Google token cache survives
// between calls. The key changes whenever the configuration does.
let instance: { key: string; value: ActiveProvider } | null = null;

/** The provider to write with, or null when the reply is off or misconfigured. */
export async function getActiveProvider(): Promise<ActiveProvider | null> {
  const { config } = await getAutoReplyResolution();
  if (!config) return null;
  const key = JSON.stringify(config);
  if (instance?.key === key) return instance.value;
  const value = { provider: providerFor(config), config };
  instance = { key, value };
  return value;
}
