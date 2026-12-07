"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { BRAND } from "@/config/brand";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import {
  mayReuseStoredPassword,
  parseMailConfig,
  validateMailTransport,
  validPassword,
  type ActiveMail,
  type StoredMailTransport,
} from "@/lib/mail/config";
import { TARGET_MESSAGE } from "@/lib/mail/net-guard";
import { clearMailConfigCache, getMailResolution } from "@/lib/mail/runtime";
import { sendTestMail } from "@/lib/mail/send";
import {
  openMailPassword,
  readStoredMailTransport,
  sealMailPassword,
  writeStoredMailTransport,
} from "@/lib/mail/store";
import { testMail } from "@/lib/mail/templates";
import { allowMailTest, MAIL_TEST_LABEL } from "@/lib/mail/test-result";
import { notifyMailSettingsChanged } from "@/lib/notifications";
import { requireActiveUser } from "@/lib/session";

// The password and its ciphertext never leave this module: not into an audit
// row, a log line, an error message or the returned state. The audit rows say
// only WHETHER the password changed.

export interface MailFormState {
  ok?: boolean;
  message?: string;
  error?: string;
}

const ENV_LOCKED = "Die E-Mail-Einstellungen sind durch Umgebungsvariablen festgelegt und hier nicht änderbar.";
const PASSWORD_FOR_NEW_HOST = "Der Server wurde geändert. Bitte das Passwort erneut eingeben.";
const PASSWORD_UNREADABLE =
  "Das gespeicherte Passwort kann mit dem aktuellen Schlüssel nicht gelesen werden. Bitte neu eingeben.";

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

  const parsed = validateMailTransport(fieldsOf(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  const d = parsed.data;

  const typed = String(formData.get("password") ?? "");
  if (typed !== "" && !validPassword(typed)) {
    return { error: "Das Passwort ist ungültig (höchstens 256 Zeichen, ohne Zeilenumbruch)." };
  }
  const stored = await readStoredMailTransport();
  const before = stored?.passwordEnc ?? null;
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

  const next: StoredMailTransport = { ...d, passwordEnc, ...(stored?.lastTest ? { lastTest: stored.lastTest } : {}) };
  await prisma.$transaction(async (tx) => {
    await writeStoredMailTransport(next, tx);
    await audit(tx, admin.id, "settings.mail", {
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

/** Remove the stored password (a server without login). */
export async function removeMailPasswordAction(
  _prev: MailFormState | undefined,
  _formData: FormData,
): Promise<MailFormState> {
  const admin = await requireAdmin();
  if ((await getMailResolution()).mode === "env") return { error: ENV_LOCKED };
  const stored = await readStoredMailTransport();
  if (!stored?.passwordEnc) return { error: "Es ist kein Passwort gespeichert." };

  await prisma.$transaction(async (tx) => {
    await writeStoredMailTransport({ ...stored, passwordEnc: null }, tx);
    await audit(tx, admin.id, "settings.mail", {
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
    if (!env) return { error: "SMTP_URL oder MAIL_FROM fehlt oder ist ungültig." };
    config = { transport: { kind: "url", url: env.smtpUrl }, from: env.from };
    detail = { mode: "env" };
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
    } else if (d.user && stored?.passwordEnc) {
      if (!mayReuseStoredPassword(stored, d.host)) return { error: PASSWORD_FOR_NEW_HOST };
      const opened = openMailPassword(stored.passwordEnc);
      if (!opened.ok) return { error: PASSWORD_UNREADABLE };
      password = opened.value;
    }
    config = {
      transport: { kind: "fields", host: d.host, port: d.port, security: d.security, user: d.user, password },
      from: d.from,
    };
    detail = { mode: "app", host: d.host, port: d.port, security: d.security };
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
