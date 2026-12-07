import nodemailer, { type Transporter } from "nodemailer";
import { mailConfig } from "@/lib/mail/config";

// The one place that talks SMTP. `sendMail` never throws: a dead or slow mail
// server must not turn an approval or a password change into an error. Callers
// invoke it only after their database transaction has committed (and, where
// the response should not wait, from `after()`).

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  attachments?: { filename: string; content: Uint8Array; contentType: string }[];
}

let cached: { url: string; transport: Transporter } | null = null;

function transportFor(smtpUrl: string): Transporter {
  if (cached?.url === smtpUrl) return cached.transport;
  const transport = nodemailer.createTransport(smtpUrl, {
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  cached = { url: smtpUrl, transport };
  return transport;
}

/** True when the server accepted the message; false when mail is off or sending failed. */
export async function sendMail(mail: OutgoingMail): Promise<boolean> {
  const config = mailConfig();
  if (!config) return false;
  try {
    await transportFor(config.smtpUrl).sendMail({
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
    // Codes only: the error message can contain the recipient or server reply.
    const err = e as { code?: string; responseCode?: number; command?: string };
    console.error("mail: sending failed", err.code ?? "", err.responseCode ?? "", err.command ?? "");
    return false;
  }
}
