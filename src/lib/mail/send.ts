import nodemailer, { type Transporter } from "nodemailer";
import { createHash } from "node:crypto";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { appTransportOptions, type ActiveMail } from "@/lib/mail/config";
import { GraphMailError, graphSendMail } from "@/lib/mail/graph";
import { checkSmtpTarget } from "@/lib/mail/net-guard";
import { getMailConfig } from "@/lib/mail/runtime";
import { classifyMailError, type MailTestResult } from "@/lib/mail/test-result";

// The one place that talks SMTP or Microsoft Graph. `sendMail` never throws: a dead or slow mail
// server must not turn an approval or a password change into an error. Callers
// invoke it only after their database transaction has committed (and, where
// the response should not wait, from `after()`).

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  attachments?: { filename: string; content: Uint8Array; contentType: string }[];
}

const TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };

let cached: { key: string; transport: Transporter } | null = null;

function cachedTransport(key: string, create: () => Transporter): Transporter {
  const hash = createHash("sha256").update(key).digest("hex");
  if (cached?.key === hash) return cached.transport;
  const transport = create();
  cached = { key: hash, transport };
  return transport;
}

type Built = { ok: true; transport: Transporter } | { ok: false; result: MailTestResult };

/**
 * The environment's SMTP_URL is used as is (operator-controlled, opportunistic
 * STARTTLS). An admin-entered host is resolved and checked first, and the
 * connection goes to the checked IP.
 */
async function transportFor(t: Exclude<ActiveMail["transport"], { kind: "graph" }>): Promise<Built> {
  if (t.kind === "url") {
    return { ok: true, transport: cachedTransport(t.url, () => nodemailer.createTransport({ url: t.url, ...TIMEOUTS })) };
  }
  const target = await checkSmtpTarget(t.host, t.security);
  if (!target.ok) return { ok: false, result: target.problem === "dns" ? "unreachable" : target.problem };
  const options: SMTPTransport.Options = { ...appTransportOptions(t, target.ip), ...TIMEOUTS };
  return { ok: true, transport: cachedTransport(JSON.stringify(options), () => nodemailer.createTransport(options)) };
}

/** Codes only: the error message can contain the recipient or server reply. */
function logFailure(e: unknown): void {
  if (e instanceof GraphMailError) {
    console.error("mail: graph sending failed", e.stage, e.status ?? "", e.code);
    return;
  }
  const err = e as { code?: string; responseCode?: number; command?: string };
  console.error("mail: sending failed", err.code ?? "", err.responseCode ?? "", err.command ?? "");
}

/** True when the server (or Graph) accepted the message; false when mail is off or sending failed. */
export async function sendMail(mail: OutgoingMail): Promise<boolean> {
  try {
    const config = await getMailConfig();
    if (!config) return false;
    if (config.transport.kind === "graph") {
      await graphSendMail(config.transport, config.from, mail);
      return true;
    }
    const built = await transportFor(config.transport);
    if (!built.ok) {
      console.error("mail: server address refused", built.result);
      return false;
    }
    await built.transport.sendMail({
      from: config.from,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      attachments: mail.attachments?.map((a) => ({
        filename: a.filename,
        content: Buffer.from(a.content),
        contentType: a.contentType,
      })),
    });
    return true;
  } catch (e) {
    logFailure(e);
    return false;
  }
}

/**
 * Sends one message with the given settings (the admin form's current values
 * or the environment's) and says in a category how it went. Never throws.
 */
export async function sendTestMail(
  config: Pick<ActiveMail, "transport" | "from">,
  mail: { to: string; subject: string; text: string },
): Promise<MailTestResult> {
  try {
    if (config.transport.kind === "graph") {
      await graphSendMail(config.transport, config.from, mail);
      return "sent";
    }
    const built = await transportFor(config.transport);
    if (!built.ok) return built.result;
    await built.transport.sendMail({ from: config.from, ...mail });
    return "sent";
  } catch (e) {
    logFailure(e);
    return classifyMailError(e);
  }
}
