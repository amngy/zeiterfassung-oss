"use server";

import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import {
  parseServiceAccount,
  validateGraphReplyFields,
  type AutoReplyConfig,
  type StoredAutoReply,
  type StoredGraphReply,
} from "@/lib/autoreply/config";
import { loadUserFacts, mailboxOf } from "@/lib/autoreply/desired";
import { AutoReplyProfileError, getProfile, saveMailboxOverride } from "@/lib/autoreply/profile";
import { normalizeAutoReplyPolicy } from "@/lib/autoreply/policy";
import { clearAutoReplyConfigCache, getAutoReplyResolution, providerFor } from "@/lib/autoreply/runtime";
import {
  openAutoReplyGoogleKey,
  openAutoReplyGraphSecret,
  readStoredAutoReply,
  sealAutoReplyGoogleKey,
  sealAutoReplyGraphSecret,
  writeStoredAutoReply,
} from "@/lib/autoreply/store";
import { syncAutoReply } from "@/lib/autoreply/sync";
import { DEFAULT_TEMPLATES } from "@/lib/autoreply/templates";
import { CONNECTION_TEST_LABEL, classifyConnectionError, type ConnectionTestResult } from "@/lib/autoreply/test-result";
import { syncAllAutoRepliesLater } from "@/lib/autoreply/trigger";
import { normalizePem, validGraphSecret } from "@/lib/mail/config";
import { parseGraphCertificate } from "@/lib/mail/graph-cert";
import { requireActiveUser } from "@/lib/session";
import { setSetting } from "@/lib/settings";
import { ABSENCE_KINDS } from "@/lib/time/absence-kinds";
import { autoReplyPolicySchema, templateFieldName, templatesToOverrides } from "@/lib/validation/autoreply";

// The secrets (Graph client secret or certificate PEM, Google service account
// key) and their ciphertext never leave this module: not into an audit row, a
// log line, an error message or the returned state. The audit rows say only
// WHETHER the secret changed.

export interface AutoReplyAdminState {
  ok?: boolean;
  message?: string;
  error?: string;
  section?: string;
}

const ENV_LOCKED = "Die Einstellungen zur Abwesenheitsnotiz sind durch Umgebungsvariablen festgelegt und hier nicht änderbar.";
const SECRET_CHANGED = "Mandant, Anwendung oder Anmeldeart wurde geändert. Bitte das Geheimnis erneut eingeben.";
const SECRET_UNREADABLE = "Das gespeicherte Geheimnis kann mit dem aktuellen Schlüssel nicht gelesen werden. Bitte neu eingeben.";
const SECRET_MISSING = "Bitte das Geheimnis (Zertifikat oder Clientschlüssel bzw. Dienstkonto-Schlüssel) eingeben.";

async function requireAdmin() {
  const admin = await requireActiveUser();
  if (admin.role !== "ADMIN") throw new Error("forbidden");
  return admin;
}

function refresh(): void {
  clearAutoReplyConfigCache();
  revalidatePath("/admin/abwesenheitsnotiz");
  revalidatePath("/konto");
}

// ── Connection ───────────────────────────────────────────────────────────────

interface FormConnection {
  /** What is stored if the form is saved. */
  row: StoredAutoReply;
  /** What a test connects with. Null while the form has no usable secret. */
  config: AutoReplyConfig | null;
  secretChanged: boolean;
  /** The secret typed or stored cannot be read (wrong key). */
  unreadable: boolean;
}

/** The stored Graph secret may only go back to the same tenant, application and credential type. */
function mayReuseGraphSecret(
  stored: StoredAutoReply | null,
  next: { tenantId: string; clientId: string; credential: string },
): stored is StoredGraphReply {
  return (
    stored?.provider === "graph" &&
    stored.tenantId.trim().toLowerCase() === next.tenantId.trim().toLowerCase() &&
    stored.clientId.trim().toLowerCase() === next.clientId.trim().toLowerCase() &&
    stored.credential === next.credential
  );
}

/**
 * Reads the connection form: `provider` (graph | google), `enabled` ("on"), and
 * for Graph `tenantId`, `clientId`, `credential` (secret | certificate) and
 * `secret`; for Google `serviceAccount` (the JSON key). An empty secret field
 * keeps the stored secret where that is safe.
 */
function connectionFromForm(formData: FormData, stored: StoredAutoReply | null): { error: string } | FormConnection {
  const enabled = formData.get("enabled") === "on";
  const provider = formData.get("provider");

  if (provider === "google") {
    const typed = String(formData.get("serviceAccount") ?? "").trim();
    let plain: string | null = null;
    let sealed: string | null = null;
    let unreadable = false;
    if (typed) {
      const account = parseServiceAccount(typed);
      if (!account) return { error: "Der Schlüssel ist ungültig. Erwartet wird die JSON-Datei des Dienstkontos (client_email und private_key)." };
      plain = typed;
    } else if (stored?.provider === "google" && stored.serviceAccountEnc) {
      sealed = stored.serviceAccountEnc;
      const opened = openAutoReplyGoogleKey(sealed);
      if (opened.ok) plain = opened.value;
      else unreadable = true;
    }
    const account = plain ? parseServiceAccount(plain) : null;
    if (enabled && unreadable) return { error: SECRET_UNREADABLE };
    if (enabled && !account) return { error: SECRET_MISSING };
    const serviceAccountEnc = typed ? sealAutoReplyGoogleKey(typed) : sealed;
    return {
      row: {
        provider: "google",
        enabled,
        clientEmail: account?.clientEmail ?? (stored?.provider === "google" ? stored.clientEmail : ""),
        serviceAccountEnc,
        ...(stored?.lastTest ? { lastTest: stored.lastTest } : {}),
      },
      config: account ? { kind: "google", clientEmail: account.clientEmail, privateKey: account.privateKey } : null,
      secretChanged: typed !== "",
      unreadable,
    };
  }

  if (provider !== "graph") return { error: "Bitte Microsoft 365 oder Google Workspace wählen." };
  const parsed = validateGraphReplyFields({
    enabled,
    tenantId: formData.get("tenantId"),
    clientId: formData.get("clientId"),
    credential: formData.get("credential"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  const d = parsed.data;
  const typed = String(formData.get("secret") ?? "");

  let plain: string | null = null;
  let sealed: string | null = null;
  let unreadable = false;
  if (typed !== "") {
    if (!validGraphSecret(d.credential, typed)) {
      return {
        error:
          d.credential === "certificate"
            ? "Das Zertifikat ist ungültig. Erwartet werden ein privater Schlüssel und ein Zertifikat im PEM-Format."
            : "Das Geheimnis ist ungültig (höchstens 512 Zeichen, ohne Zeilenumbruch).",
      };
    }
    plain = d.credential === "certificate" ? normalizePem(typed) : typed;
  } else if (stored?.provider === "graph" && stored.secretEnc) {
    if (!mayReuseGraphSecret(stored, d)) return { error: SECRET_CHANGED };
    sealed = stored.secretEnc;
    const opened = openAutoReplyGraphSecret(sealed);
    if (opened.ok) plain = opened.value;
    else unreadable = true;
  }
  if (plain !== null && d.credential === "certificate") {
    const cert = parseGraphCertificate(plain);
    if (!cert.ok && (typed !== "" || enabled)) return { error: cert.reason };
  }
  if (enabled && unreadable) return { error: SECRET_UNREADABLE };
  if (enabled && plain === null) return { error: SECRET_MISSING };

  return {
    row: {
      provider: "graph",
      enabled,
      tenantId: d.tenantId,
      clientId: d.clientId,
      credential: d.credential,
      secretEnc: typed !== "" ? sealAutoReplyGraphSecret(plain!) : sealed,
      ...(stored?.lastTest ? { lastTest: stored.lastTest } : {}),
    },
    config:
      plain === null
        ? null
        : {
            kind: "graph",
            tenantId: d.tenantId,
            clientId: d.clientId,
            credential: d.credential === "secret" ? { type: "secret", secret: plain } : { type: "certificate", pem: plain },
          },
    secretChanged: typed !== "",
    unreadable,
  };
}

/**
 * Save the connection. Form fields: `provider` ("graph" | "google"), `enabled`
 * ("on"); Graph: `tenantId`, `clientId`, `credential` ("secret" | "certificate"),
 * `secret`; Google: `serviceAccount`. An empty secret field keeps the stored one
 * (for Graph only for the same tenant, application and credential type). In
 * environment mode nothing can be saved.
 */
export async function saveAutoReplyConnectionAction(
  _prev: AutoReplyAdminState | undefined,
  formData: FormData,
): Promise<AutoReplyAdminState> {
  const admin = await requireAdmin();
  if ((await getAutoReplyResolution()).mode === "env") return { section: "connection", error: ENV_LOCKED };

  const stored = await readStoredAutoReply();
  const form = connectionFromForm(formData, stored);
  if ("error" in form) return { section: "connection", error: form.error };
  const { row } = form;

  await prisma.$transaction(async (tx) => {
    await writeStoredAutoReply(row, tx);
    await writeAudit(tx, {
      actorUserId: admin.id,
      action: "settings.autoReplyTransport",
      targetType: "Setting",
      newValue:
        row.provider === "graph"
          ? { provider: "graph", enabled: row.enabled, tenantId: row.tenantId, clientId: row.clientId, credential: row.credential, secretChanged: form.secretChanged }
          : { provider: "google", enabled: row.enabled, clientEmail: row.clientEmail, secretChanged: form.secretChanged },
    });
  });
  refresh();
  // Replies that were waiting for a provider are written now.
  syncAllAutoRepliesLater();
  return { section: "connection", ok: true, message: "Verbindung gespeichert." };
}

/**
 * "Verbindung testen": reads the automatic-reply setting of the signed-in
 * admin's own mailbox and writes nothing. With a `provider` field the values in
 * the form are tested without saving them; without one (or in environment
 * mode) the settings in use are.
 */
export async function testAutoReplyConnectionAction(
  _prev: AutoReplyAdminState | undefined,
  formData: FormData,
): Promise<AutoReplyAdminState> {
  const admin = await requireAdmin();
  const resolution = await getAutoReplyResolution();
  let config: AutoReplyConfig | null = resolution.config;
  let storedForTest: StoredAutoReply | null = null;
  let detail: Prisma.InputJsonObject = { mode: resolution.mode };

  if (resolution.mode !== "env" && formData.get("provider")) {
    storedForTest = await readStoredAutoReply();
    const form = connectionFromForm(formData, storedForTest);
    if ("error" in form) return { section: "connection", error: form.error };
    if (form.unreadable) return { section: "connection", error: SECRET_UNREADABLE };
    config = form.config;
    detail = { mode: "app", provider: form.row.provider };
  }
  if (!config) return { section: "connection", error: "Es ist keine Verbindung eingerichtet." };
  if (config.kind === "fake") return { section: "connection", ok: true, message: "Testanbieter (nur für Tests): kein Postfach wird gelesen." };

  const user = await loadUserFacts(admin.id);
  if (!user) return { section: "connection", error: "Konto nicht gefunden." };
  const mailbox = mailboxOf(user, await getProfile(admin.id), config.kind, config.kind === "graph" ? config.tenantId : undefined);

  let result: ConnectionTestResult = "ok";
  try {
    await providerFor(config).test(mailbox);
  } catch (e) {
    result = classifyConnectionError(e);
  }
  await writeAudit(prisma, {
    actorUserId: admin.id,
    action: "settings.autoReplyTest",
    targetType: "Setting",
    newValue: { ...detail, result },
  });
  // Remember the result next to the saved row, when the settings in use are the stored ones.
  if (resolution.mode === "app") {
    const current = await readStoredAutoReply();
    if (current) await writeStoredAutoReply({ ...current, lastTest: { at: new Date().toISOString(), result } });
    clearAutoReplyConfigCache();
  }
  revalidatePath("/admin/abwesenheitsnotiz");
  return result === "ok"
    ? { section: "connection", ok: true, message: CONNECTION_TEST_LABEL.ok }
    : { section: "connection", error: `Test fehlgeschlagen: ${CONNECTION_TEST_LABEL[result]}` };
}

// ── Policy ───────────────────────────────────────────────────────────────────

/**
 * Save the policy. Form fields: `mode` (optIn | optOut), `types` (one value per
 * ticked absence kind), `vacationWording` ("on"), `maxExternalAudience`
 * (none | contactsOnly | all), `lookAheadDays`, `defaultLanguage` (de | en |
 * both), `forwardingAllowed` ("on"), `allowedForwardDomains` (text: domains
 * separated by spaces, commas or lines) and the eight template texts
 * `tpl_<vacation|neutral>_<de|en>_<internal|external>` (see templateFieldName);
 * a text left empty or equal to the default follows the default.
 */
export async function saveAutoReplyPolicyAction(
  _prev: AutoReplyAdminState | undefined,
  formData: FormData,
): Promise<AutoReplyAdminState> {
  const admin = await requireAdmin();
  const text = (name: string) => String(formData.get(name) ?? "");
  const tpl = (n: "vacation" | "neutral", l: "de" | "en") => ({
    internal: text(templateFieldName(n, l, "internal")),
    external: text(templateFieldName(n, l, "external")),
  });
  const parsed = autoReplyPolicySchema.safeParse({
    mode: formData.get("mode"),
    types: formData.getAll("types").filter((v): v is string => typeof v === "string" && (ABSENCE_KINDS as readonly string[]).includes(v)),
    vacationWording: formData.get("vacationWording") === "on",
    maxExternalAudience: formData.get("maxExternalAudience"),
    lookAheadDays: formData.get("lookAheadDays"),
    defaultLanguage: formData.get("defaultLanguage"),
    forwardingAllowed: formData.get("forwardingAllowed") === "on",
    allowedForwardDomains: text("allowedForwardDomains"),
    templates: { vacation: { de: tpl("vacation", "de"), en: tpl("vacation", "en") }, neutral: { de: tpl("neutral", "de"), en: tpl("neutral", "en") } },
  });
  if (!parsed.success) return { section: "policy", error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };

  const d = parsed.data;
  const policy = normalizeAutoReplyPolicy({ ...d, templates: templatesToOverrides(d.templates, DEFAULT_TEMPLATES) });
  await prisma.$transaction(async (tx) => {
    await setSetting("autoReplyPolicy", policy, tx);
    await writeAudit(tx, {
      actorUserId: admin.id,
      action: "settings.autoReplyPolicy",
      targetType: "Setting",
      // The template texts are not copied into the trail, only that they differ from the defaults.
      newValue: { ...policy, templates: policy.templates ? "angepasst" : "Standard" } as Prisma.InputJsonValue,
    });
  });
  revalidatePath("/admin/abwesenheitsnotiz");
  revalidatePath("/konto");
  // The new rules apply to the replies already written.
  syncAllAutoRepliesLater();
  return { section: "policy", ok: true, message: "Einstellungen gespeichert." };
}

// ── Per employee ─────────────────────────────────────────────────────────────

/** "Jetzt synchronisieren": reconciles one employee's mailbox now. Form field: `userId`. */
export async function syncAutoReplyNowAction(
  _prev: AutoReplyAdminState | undefined,
  formData: FormData,
): Promise<AutoReplyAdminState> {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  if (!userId) return { section: "status", error: "Bitte eine Person wählen." };
  const outcome = await syncAutoReply(userId, { reason: "admin", actorId: admin.id });
  revalidatePath("/admin/abwesenheitsnotiz");
  if (outcome.skipped === "provider-off") return { section: "status", error: "Es ist keine Verbindung eingerichtet." };
  if (outcome.skipped === "no-user") return { section: "status", error: "Konto nicht gefunden." };
  if (outcome.reply === "error" || outcome.forward === "error") {
    return { section: "status", error: "Die Synchronisierung ist fehlgeschlagen. Der Fehlercode steht in der Liste." };
  }
  if (outcome.reply === "manual") return { section: "status", ok: true, message: "Das Postfach enthält eine von Hand gesetzte Antwort. Sie wurde nicht verändert." };
  return { section: "status", ok: true, message: "Synchronisiert." };
}

/**
 * Set or clear the mailbox of one employee when the login address is not the
 * mailbox. Form fields: `userId`, `mailbox` (an address or an object id; empty clears).
 */
export async function saveMailboxOverrideAction(
  _prev: AutoReplyAdminState | undefined,
  formData: FormData,
): Promise<AutoReplyAdminState> {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  if (!userId) return { section: "status", error: "Bitte eine Person wählen." };
  try {
    await saveMailboxOverride({ userId, actorId: admin.id, value: String(formData.get("mailbox") ?? "") });
  } catch (e) {
    if (e instanceof AutoReplyProfileError) return { section: "status", error: e.message };
    throw e;
  }
  revalidatePath("/admin/abwesenheitsnotiz");
  await syncAutoReply(userId, { reason: "profile", actorId: admin.id });
  return { section: "status", ok: true, message: "Postfach gespeichert." };
}
