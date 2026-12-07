import { describe, expect, it } from "vitest";
import { GraphMailError } from "./graph";
import { allowMailTest, classifyMailError, MAIL_TEST_LABEL, TEST_LIMIT, TEST_WINDOW_MS } from "./test-result";

describe("classifyMailError", () => {
  it("maps nodemailer codes to categories", () => {
    expect(classifyMailError({ code: "ECONNREFUSED" })).toBe("unreachable");
    expect(classifyMailError({ code: "ENOTFOUND" })).toBe("unreachable");
    expect(classifyMailError({ code: "ETIMEDOUT" })).toBe("timeout");
    expect(classifyMailError({ code: "EAUTH" })).toBe("auth");
    expect(classifyMailError({ code: "EENVELOPE", command: "MAIL FROM" })).toBe("sender");
    expect(classifyMailError({ code: "EENVELOPE", command: "RCPT TO" })).toBe("recipient");
    expect(classifyMailError({ code: "ESOCKET", message: "write EPROTO ssl3_get_record:wrong version number" })).toBe("tls");
    expect(classifyMailError({ code: "ESOCKET", message: "Hostname/IP does not match certificate's altnames" })).toBe("tls");
    expect(classifyMailError({ code: "DEPTH_ZERO_SELF_SIGNED_CERT" })).toBe("tls");
    expect(classifyMailError({ code: "ESOCKET", message: "read ECONNRESET" })).toBe("unreachable");
  });

  it("falls back to a generic category", () => {
    expect(classifyMailError(new Error("boom"))).toBe("failed");
    expect(classifyMailError(null)).toBe("failed");
  });

  it("has a German label for every category and never repeats a server reply", () => {
    const err = { code: "EAUTH", message: "535 5.7.8 secret@firma.de rejected", response: "535 secret@firma.de" };
    expect(MAIL_TEST_LABEL[classifyMailError(err)]).toBe("Anmeldung abgelehnt");
  });
});

describe("classifyMailError for Graph", () => {
  const send = (status: number | null, code: string) => classifyMailError(new GraphMailError("send", status, code));
  const token = (status: number | null, code: string) => classifyMailError(new GraphMailError("token", status, code));

  it("a refused token request is a login problem", () => {
    expect(token(401, "invalid_client")).toBe("auth");
    expect(token(400, "AADSTS90002")).toBe("auth");
    expect(token(400, "unauthorized_client")).toBe("auth");
    expect(token(null, "invalid_certificate")).toBe("auth");
  });

  it("network failures are unreachable or a timeout", () => {
    expect(token(null, "ENOTFOUND")).toBe("unreachable");
    expect(send(null, "ECONNREFUSED")).toBe("unreachable");
    expect(send(null, "ENETWORK")).toBe("unreachable");
    expect(send(null, "ETIMEDOUT")).toBe("timeout");
    expect(token(null, "UND_ERR_CONNECT_TIMEOUT")).toBe("timeout");
    expect(send(null, "CERT_HAS_EXPIRED")).toBe("tls");
  });

  it("401 and 403 when sending mean a missing Mail.Send permission", () => {
    expect(send(403, "ErrorAccessDenied")).toBe("permission");
    expect(send(401, "InvalidAuthenticationToken")).toBe("permission");
    expect(MAIL_TEST_LABEL.permission).toBe("Keine Berechtigung zum Senden (Mail.Send)");
  });

  it("an unknown mailbox is a sender problem", () => {
    expect(send(404, "ResourceNotFound")).toBe("sender");
    expect(send(404, "whatever")).toBe("sender");
    expect(send(400, "ErrorInvalidUser")).toBe("sender");
    expect(send(403, "MailboxNotEnabledForRESTAPI")).toBe("sender");
  });

  it("an invalid recipient, anything else is generic", () => {
    expect(send(400, "ErrorInvalidRecipients")).toBe("recipient");
    expect(send(400, "ErrorInvalidRequest")).toBe("failed");
    expect(send(500, "ErrorInternalServerError")).toBe("failed");
  });

  it("the error carries no message text", () => {
    expect(new GraphMailError("send", 403, "ErrorAccessDenied").message).toBe("Graph send 403 ErrorAccessDenied");
  });
});

describe("allowMailTest", () => {
  it("allows five per ten minutes per admin", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < TEST_LIMIT; i++) expect(allowMailTest("a1", t0 + i)).toBe(true);
    expect(allowMailTest("a1", t0 + 10)).toBe(false);
    expect(allowMailTest("a2", t0 + 10)).toBe(true);
    expect(allowMailTest("a1", t0 + TEST_WINDOW_MS + 1)).toBe(true);
  });
});
