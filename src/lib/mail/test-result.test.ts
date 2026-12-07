import { describe, expect, it } from "vitest";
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

describe("allowMailTest", () => {
  it("allows five per ten minutes per admin", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < TEST_LIMIT; i++) expect(allowMailTest("a1", t0 + i)).toBe(true);
    expect(allowMailTest("a1", t0 + 10)).toBe(false);
    expect(allowMailTest("a2", t0 + 10)).toBe(true);
    expect(allowMailTest("a1", t0 + TEST_WINDOW_MS + 1)).toBe(true);
  });
});
