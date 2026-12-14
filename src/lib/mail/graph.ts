import { senderAddress, senderName } from "@/lib/mail/config";
import {
  GRAPH_ORIGIN,
  GRAPH_TIMEOUT_MS,
  GraphMailError,
  dropGraphToken,
  getGraphToken,
  networkError,
  jsonOf,
  type FetchLike,
} from "@/lib/graph/token";
import type { GraphTransport } from "@/lib/mail/config";

// Sending through Microsoft Graph (app-only, client credentials). The login
// itself lives in @/lib/graph/token, shared with the out-of-office provider;
// it is re-exported here so mail code and its tests keep one import. Only the
// sender (URL-encoded) is put into a URL.

export { clearGraphTokenCache, getGraphToken, GraphMailError, tokenForm } from "@/lib/graph/token";

export interface GraphMail {
  to: string;
  subject: string;
  text: string;
  attachments?: { filename: string; content: Uint8Array; contentType: string }[];
}

export function sendMailUrl(from: string): string {
  return `${GRAPH_ORIGIN}/v1.0/users/${encodeURIComponent(senderAddress(from))}/sendMail`;
}

/** The sendMail body: plain text, attachments as base64, nothing kept in Sent Items. */
export function sendMailBody(from: string, mail: GraphMail) {
  const name = senderName(from);
  return {
    message: {
      subject: mail.subject,
      body: { contentType: "Text", content: mail.text },
      from: { emailAddress: { address: senderAddress(from), ...(name ? { name } : {}) } },
      toRecipients: [{ emailAddress: { address: mail.to } }],
      ...(mail.attachments?.length
        ? {
            attachments: mail.attachments.map((a) => ({
              "@odata.type": "#microsoft.graph.fileAttachment",
              name: a.filename,
              contentType: a.contentType,
              contentBytes: Buffer.from(a.content).toString("base64"),
            })),
          }
        : {}),
    },
    saveToSentItems: false,
  };
}

// ── Sending ──────────────────────────────────────────────────────────────────

/** Sends one message; resolves when Graph accepted it (202). Throws GraphMailError. */
export async function graphSendMail(
  transport: GraphTransport,
  from: string,
  mail: GraphMail,
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  const body = JSON.stringify(sendMailBody(from, mail));
  // A 401 can mean the cached token was revoked: one retry with a fresh one.
  for (let attempt = 0; ; attempt++) {
    const token = await getGraphToken(transport, fetchImpl);
    let res: Response;
    try {
      res = await fetchImpl(sendMailUrl(from), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
      });
    } catch (e) {
      throw networkError("send", e);
    }
    if (res.status === 202) return;
    if (res.status === 401 && attempt === 0) {
      dropGraphToken(transport);
      continue;
    }
    const error = (await jsonOf(res)).error as { code?: unknown } | undefined;
    throw new GraphMailError("send", res.status, typeof error?.code === "string" ? error.code : "unknown");
  }
}
