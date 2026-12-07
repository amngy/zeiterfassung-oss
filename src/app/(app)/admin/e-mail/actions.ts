"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { BRAND } from "@/config/brand";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import {
  mayReuseStoredGraphSecret,
  mayReuseStoredPassword,
  normalizePem,
  parseMailConfig,
  validateGraphTransport,
  validateMailTransport,
  validGraphSecret,
  validPassword,
  type ActiveMail,
  type GraphFields,
  type StoredMailTransport,
} from "@/lib/mail/config";
import { parseGraphCertificate } from "@/lib/mail/graph-cert";
import { TARGET_MESSAGE } from "@/lib/mail/net-guard";
import { clearMailConfigCache, getMailResolution } from "@/lib/mail/runtime";
import { sendTestMail } from "@/lib/mail/send";
import {
  openGraphSecret,
  openMailPassword,
  readStoredMailTransport,
  sealGraphSecret,
  sealMailPassword,
  writeStoredMailTransport,
} from "@/lib/mail/store";
import { testMail } from "@/lib/mail/templates";
import { allowMailTest, MAIL_TEST_LABEL } from "@/lib/mail/test-result";
import { notifyMailSettingsChanged } from "@/lib/notifications";
import { requireActiveUser } from "@/lib/session";

// The password, the Graph secret (client secret or certificate PEM) and their
// ciphertext never leave this module: not into an audit row, a log line, an
// error message or the returned state. The audit rows say only WHETHER the
// secret changed.

export interface MailFormState {
  ok?: boolean;
  message?: string;
  error?: string;
}

const ENV_LOCKED = "Die E-Mail-Einstellungen sind durch Umgebungsvariablen festgelegt und hier nicht änderbar.";
const PASSWORD_FOR_NEW_HOST = "Der Server wurde geändert. Bitte das Passwort erneut eingeben.";
const PASSWORD_UNREADABLE =
  "Das gespeicherte Passwort kann mit dem aktuellen Schlüssel nicht gelesen werden. Bitte neu eingeben.";
const SECRET_CHANGED = "Mandant, Anwendung oder Anmeldeart wurde geändert. Bitte das Geheimnis erneut eingeben.";
const SECRET_UNREADABLE =
  "Das gespeicherte Geheimnis kann mit dem aktuellen Schlüssel nicht gelesen werden. Bitte neu eingeben.";
const SECRET_MISSING = "Bitte das Geheimnis (Zertifikat oder Clientschlüssel) eingeben.";

async function requireAdmin() {
  const admin = await requireActiveUser();
  if (admin.role !== "ADMIN") throw new Error("forbidden");
  return admin;
}

function fieldsOf(formData: FormData) {
  return {
    enabled: formData.get("enabled") === "on",
    host: formData.get("host"),
    port: formData.get("port"),
    security: formData.get("security"),
    user: formData.get("user") ?? "",
    from: formData.get("from"),
  };
}

function graphFieldsOf(formData: FormData) {
  return {
    enabled: formData.get("enabled") === "on",
    tenantId: formData.get("tenantId"),
    clientId: formData.get("clientId"),
    credential: formData.get("credential"),
    from: formData.get("from"),
  };
}

const isGraph = (formData: FormData) => formData.get("transport") === "graph";

interface GraphSecret {
  /** Plain secret or PEM; null when none is stored or it cannot be read. */
  plain: string | null;
  /** The stored ciphertext that stays when nothing new was typed. */
  sealed: string | null;
  /** Typed in the form just now. */
  fresh: boolean;
  unreadable: boolean;
}

/** The typed secret, or the stored one when tenant, application and credential type are unchanged. */
function graphSecretFor(
  d: GraphFields,
  typed: string,
  stored: StoredMailTransport | null,
): { error: string } | GraphSecret {
  if (typed !== "") {
    if (!validGraphSecret(d.credential, typed)) {
      return {
        error:
          d.credential === "certificate"
            ? "Das Zertifikat ist ungültig. Erwartet werden ein privater Schlüssel und ein Zertifikat im PEM-Format."
            : "Das Geheimnis ist ungültig (höchstens 512 Zeichen, ohne Zeilenumbruch).",
      };
    }
    return { plain: d.credential === "certificate" ? normalizePem(typed) : typed, sealed: null, fresh: true, unreadable: false };
  }
  if (stored?.transport === "graph" && stored.secretEnc) {
    if (!mayReuseStoredGraphSecret(stored, d)) return { error: SECRET_CHANGED };
    const opened = openGraphSecret(stored.secretEnc);
    return { plain: opened.ok ? opened.value : null, sealed: stored.secretEnc, fresh: false, unreadable: !opened.ok };
  }
  return { plain: null, sealed: null, fresh: false, unreadable: false };
}

/** The reason a certificate PEM cannot be used (expired, key mismatch, …), or null. */
function certificateProblem(d: GraphFields, plain: string | null): string | null {
  if (d.credential !== "certificate" || plain === null) return null;
  const cert = parseGraphCertificate(plain);
  return cert.ok ? null : cert.reason;
}

async function audit(
  db: Prisma.TransactionClient | typeof prisma,
  actorId: string,
  action: string,
  value: Prisma.InputJsonObject,
): Promise<void> {
  await writeAudit(db, { actorUserId: actorId, action, targetType: "Setting", newValue: value });
}

function refresh(): void {
  clearMailConfigCache();
  revalidatePath("/admin/e-mail");
}

/** Save the form. An empty password field keeps the stored one. */
export async function saveMailSettingsAction(
  _prev: MailFormState | undefined,
  formData: FormData,
): Promise<MailFormState> {
  const admin = await requireAdmin();
  const resolution = await getMailResolution();
  if (resolution.mode === "env") return { error: ENV_LOCKED };
  if (isGraph(formData)) return saveGraph(admin.id, resolution.appOrigin, formData);

  const parsed = validateMailTransport(fieldsOf(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  const d = parsed.data;

  const typed = String(formData.get("password") ?? "");
  if (typed !== "" && !validPassword(typed)) {
    return { error: "Das Passwort ist ungültig (höchstens 256 Zeichen, ohne Zeilenumbruch)." };
  }
  const stored = await readStoredMailTransport();
  const before = stored?.transport === "smtp" ? stored.passwordEnc : null;
  // A password belongs to a user name; without one there is nothing to log in with.
  // The stored password only ever goes back to the server it was typed for.
  if (d.user && typed === "" && before && !mayReuseStoredPassword(stored, d.host)) return { error: PASSWORD_FOR_NEW_HOST };
  const passwordEnc = !d.user ? null : typed !== "" ? sealMailPassword(typed) : before;
  const passwordChanged = passwordEnc !== before;

  if (d.enabled) {
    if (!resolution.appOrigin) {
      return { error: "AUTH_URL fehlt oder ist ungültig. Ohne sie kann der E-Mail-Versand nicht eingeschaltet werden." };
    }
    if (passwordEnc && typed === "" && !openMailPassword(passwordEnc).ok) return { error: PASSWORD_UNREADABLE };
  }

  const next: StoredMailTransport = {
    transport: "smtp",
    ...d,
    passwordEnc,
    ...(stored?.lastTest ? { lastTest: stored.lastTest } : {}),
  };
  await prisma.$transaction(async (tx) => {
    await writeStoredMailTransport(next, tx);
    await audit(tx, admin.id, "settings.mail", {
      transport: "smtp",
      enabled: d.enabled,
      host: d.host,
      port: d.port,
      security: d.security,
      user: d.user,
      from: d.from,
      passwordChanged,
    });
  });
  refresh();
  after(() => notifyMailSettingsChanged(admin.id));
  return { ok: true, message: "E-Mail-Einstellungen gespeichert." };
}

/** The Graph half of the save. Switching the kind drops the other kind's fields. */
async function saveGraph(adminId: string, appOrigin: string | null, formData: FormData): Promise<MailFormState> {
  const parsed = validateGraphTransport(graphFieldsOf(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  const d = parsed.data;

  const stored = await readStoredMailTransport();
  const secret = graphSecretFor(d, String(formData.get("secret") ?? ""), stored);
  if ("error" in secret) return { error: secret.error };
  const problem = secret.fresh || d.enabled ? certificateProblem(d, secret.plain) : null;
  if (problem) return { error: problem };

  if (d.enabled) {
    if (!appOrigin) {
      return { error: "AUTH_URL fehlt oder ist ungültig. Ohne sie kann der E-Mail-Versand nicht eingeschaltet werden." };
    }
    if (secret.unreadable) return { error: SECRET_UNREADABLE };
    if (!secret.fresh && !secret.sealed) return { error: SECRET_MISSING };
  }

  const before = stored?.transport === "graph" ? stored.secretEnc : null;
  const secretEnc = secret.fresh ? sealGraphSecret(secret.plain!) : secret.sealed;
  const next: StoredMailTransport = {
    transport: "graph",
    ...d,
    secretEnc,
    ...(stored?.lastTest ? { lastTest: stored.lastTest } : {}),
  };
  await prisma.$transaction(async (tx) => {
    await writeStoredMailTransport(next, tx);
    await audit(tx, adminId, "settings.mail", {
      transport: "graph",
      enabled: d.enabled,
      tenantId: d.tenantId,
      clientId: d.clientId,
      credential: d.credential,
      from: d.from,
      secretChanged: secretEnc !== before,
    });
  });
  refresh();
  after(() => notifyMailSettingsChanged(adminId));
  return { ok: true, message: "E-Mail-Einstellungen gespeichert." };
}

/** Remove the stored password (a server without login). */
export async function removeMailPasswordAction(
  _prev: MailFormState | undefined,
  _formData: FormData,
): Promise<MailFormState> {
  const admin = await requireAdmin();
  if ((await getMailResolution()).mode === "env") return { error: ENV_LOCKED };
  const stored = await readStoredMailTransport();
  if (stored?.transport !== "smtp" || !stored.passwordEnc) return { error: "Es ist kein Passwort gespeichert." };

  await prisma.$transaction(async (tx) => {
    await writeStoredMailTransport({ ...stored, passwordEnc: null }, tx);
    await audit(tx, admin.id, "settings.mail", {
      transport: "smtp",
      enabled: stored.enabled,
      host: stored.host,
      port: stored.port,
      security: stored.security,
      user: stored.user,
      from: stored.from,
      passwordChanged: true,
    });
  });
  refresh();
  after(() => notifyMailSettingsChanged(admin.id));
  return { ok: true, message: "Das gespeicherte Passwort wurde entfernt." };
}

/**
 * Send a test mail to the signed-in admin's own address (never a free
 * recipient) with the values currently in the form, without saving them. In
 * environment mode the environment's settings are tested.
 */
export async function testMailSettingsAction(
  _prev: MailFormState | undefined,
  formData: FormData,
): Promise<MailFormState> {
  const admin = await requireAdmin();
  const resolution = await getMailResolution();
  let config: Pick<ActiveMail, "transport" | "from">;
  let detail: Prisma.InputJsonObject;
  let stored: StoredMailTransport | null = null;

  if (resolution.mode === "env") {
    // AUTH_URL is not needed to send one message.
    const env = parseMailConfig({ ...process.env, AUTH_URL: "http://localhost" });
    if (!env) return { error: "Die Umgebungsvariablen für den E-Mail-Versand fehlen oder sind ungültig." };
    if (env.transport.kind === "graph" && env.transport.credential.type === "certificate") {
      const cert = parseGraphCertificate(env.transport.credential.pem);
      if (!cert.ok) return { error: cert.reason };
    }
    config = { transport: env.transport, from: env.from };
    detail = { mode: "env", transport: env.transport.kind === "graph" ? "graph" : "smtp" };
  } else if (isGraph(formData)) {
    const parsed = validateGraphTransport(graphFieldsOf(formData));
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
    const d = parsed.data;
    stored = await readStoredMailTransport();
    const secret = graphSecretFor(d, String(formData.get("secret") ?? ""), stored);
    if ("error" in secret) return { error: secret.error };
    if (secret.unreadable) return { error: SECRET_UNREADABLE };
    if (secret.plain === null) return { error: SECRET_MISSING };
    const problem = certificateProblem(d, secret.plain);
    if (problem) return { error: problem };
    const credential =
      d.credential === "secret"
        ? ({ type: "secret", secret: secret.plain } as const)
        : ({ type: "certificate", pem: secret.plain } as const);
    config = { transport: { kind: "graph", tenantId: d.tenantId, clientId: d.clientId, credential }, from: d.from };
    detail = { mode: "app", transport: "graph", tenantId: d.tenantId, clientId: d.clientId, credential: d.credential };
  } else {
    const parsed = validateMailTransport(fieldsOf(formData));
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
    const d = parsed.data;
    stored = await readStoredMailTransport();
    const typed = String(formData.get("password") ?? "");
    let password: string | null = null;
    if (d.user && typed !== "") {
      if (!validPassword(typed)) return { error: "Das Passwort ist ungültig." };
      password = typed;
    } else if (d.user && stored?.transport === "smtp" && stored.passwordEnc) {
      if (!mayReuseStoredPassword(stored, d.host)) return { error: PASSWORD_FOR_NEW_HOST };
      const opened = openMailPassword(stored.passwordEnc);
      if (!opened.ok) return { error: PASSWORD_UNREADABLE };
      password = opened.value;
    }
    config = {
      transport: { kind: "fields", host: d.host, port: d.port, security: d.security, user: d.user, password },
      from: d.from,
    };
    detail = { mode: "app", transport: "smtp", host: d.host, port: d.port, security: d.security };
  }

  if (!allowMailTest(admin.id)) {
    return { error: "Zu viele Testmails. Bitte in einigen Minuten erneut versuchen." };
  }
  const mail = testMail({ appName: BRAND.appName, name: admin.name });
  const result = await sendTestMail(config, { to: admin.email, ...mail });

  await audit(prisma, admin.id, "settings.mail.test", { ...detail, result });
  // Read again: a save may have happened while the test mail was on its way.
  const current = stored ? await readStoredMailTransport() : null;
  if (current) await writeStoredMailTransport({ ...current, lastTest: { at: new Date().toISOString(), result } });
  clearMailConfigCache();
  revalidatePath("/admin/e-mail");

  if (result === "sent") return { ok: true, message: `Testmail an ${admin.email} gesendet.` };
  const reason = result === "blocked" || result === "insecure" ? TARGET_MESSAGE[result] : MAIL_TEST_LABEL[result];
  return { error: `Testmail fehlgeschlagen: ${reason}` };
}
