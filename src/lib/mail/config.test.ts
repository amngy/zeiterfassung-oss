import { describe, expect, it } from "vitest";
import { deriveSecretKey, open, seal } from "@/lib/secret-box";
import {
  MAIL_GRAPH_PURPOSE,
  mayReuseStoredGraphSecret,
  mayReuseStoredPassword,
  normalizePem,
  senderAddress,
  senderName,
  validateGraphTransport,
  validGraphSecret,
  appTransportOptions,
  MAIL_PASSWORD_PURPOSE,
  parseStoredMailTransport,
  resolveMailTransport,
  summarizeSmtpUrl,
  validateMailTransport,
  parseMailConfig,
  envMailSet,
} from "./config";

const APP = { AUTH_URL: "https://zeit.firma.de/" };

describe("parseMailConfig", () => {
  it("is off when any variable is missing or blank", () => {
    expect(parseMailConfig({})).toBeNull();
    expect(parseMailConfig({ ...APP, SMTP_URL: "smtp://mail.example.com:587" })).toBeNull();
    expect(parseMailConfig({ ...APP, MAIL_FROM: "no-reply@firma.de" })).toBeNull();
    expect(parseMailConfig({ ...APP, SMTP_URL: "  ", MAIL_FROM: "no-reply@firma.de" })).toBeNull();
  });

  it("is off without AUTH_URL, so mail links never come from request headers", () => {
    expect(parseMailConfig({ SMTP_URL: "smtp://mail.example.com:587", MAIL_FROM: "a@b.de" })).toBeNull();
    expect(parseMailConfig({ SMTP_URL: "smtp://mail.example.com:587", MAIL_FROM: "a@b.de", AUTH_URL: "nope" })).toBeNull();
    expect(
      parseMailConfig({ SMTP_URL: "smtp://mail.example.com:587", MAIL_FROM: "a@b.de", AUTH_URL: "ftp://x.de" }),
    ).toBeNull();
  });

  it("accepts smtp and smtps URLs with credentials", () => {
    expect(
      parseMailConfig({ ...APP, SMTP_URL: "smtp://user:pass@mail.example.com:587", MAIL_FROM: "no-reply@firma.de" }),
    ).toEqual({
      transport: { kind: "url", url: "smtp://user:pass@mail.example.com:587" },
      from: "no-reply@firma.de",
      appOrigin: "https://zeit.firma.de",
    });
    expect(parseMailConfig({ ...APP, SMTP_URL: "smtps://mail.example.com", MAIL_FROM: "a@b.de" })).not.toBeNull();
  });

  it("rejects other protocols and garbage", () => {
    expect(parseMailConfig({ ...APP, SMTP_URL: "http://mail.example.com", MAIL_FROM: "a@b.de" })).toBeNull();
    expect(parseMailConfig({ ...APP, SMTP_URL: "not a url", MAIL_FROM: "a@b.de" })).toBeNull();
  });

  it("accepts a display name and rejects a broken or multi-line sender", () => {
    const base = { ...APP, SMTP_URL: "smtp://mail.example.com:587" };
    expect(parseMailConfig({ ...base, MAIL_FROM: "Zeiterfassung <no-reply@firma.de>" })?.from).toBe(
      "Zeiterfassung <no-reply@firma.de>",
    );
    expect(parseMailConfig({ ...base, MAIL_FROM: "no-reply" })).toBeNull();
    expect(parseMailConfig({ ...base, MAIL_FROM: "a@b.de\nBcc: x@y.de" })).toBeNull();
  });
});

const KEY = deriveSecretKey({ AUTH_SECRET: "test-secret" });
const decrypt = (sealed: string) => open(sealed, MAIL_PASSWORD_PURPOSE, KEY);
const ENV_OK = { ...APP, SMTP_URL: "smtp://env.example.com:587", MAIL_FROM: "env@firma.de" };

function stored(over: Record<string, unknown> = {}) {
  return {
    enabled: true,
    host: "mail.firma.de",
    port: 587,
    security: "starttls",
    user: "zeit",
    passwordEnc: seal("s3cret", MAIL_PASSWORD_PURPOSE, KEY),
    from: "Zeiterfassung <no-reply@firma.de>",
    ...over,
  };
}

describe("resolveMailTransport", () => {
  it("environment mode when SMTP_URL and MAIL_FROM are valid", () => {
    const r = resolveMailTransport(ENV_OK, null, decrypt);
    expect(r.mode).toBe("env");
    expect(r.config).toEqual({
      transport: { kind: "url", url: "smtp://env.example.com:587" },
      from: "env@firma.de",
      appOrigin: "https://zeit.firma.de",
    });
    expect(r.problem).toBeNull();
  });

  it("the environment wins over a stored row", () => {
    const r = resolveMailTransport(ENV_OK, stored(), decrypt);
    expect(r.mode).toBe("env");
    expect(r.config?.transport).toEqual({ kind: "url", url: "smtp://env.example.com:587" });
  });

  it("half of the environment is off, with no fallback to the stored row", () => {
    for (const env of [
      { ...APP, SMTP_URL: "smtp://env.example.com:587" },
      { ...APP, MAIL_FROM: "env@firma.de" },
      { ...APP, SMTP_URL: "http://nope", MAIL_FROM: "env@firma.de" },
      { ...APP, SMTP_URL: "smtp://env.example.com", MAIL_FROM: "broken" },
    ]) {
      const r = resolveMailTransport(env, stored(), decrypt);
      expect(r).toMatchObject({ mode: "env", config: null, problem: "env-invalid" });
    }
  });

  it("a valid environment without AUTH_URL is off", () => {
    const r = resolveMailTransport({ SMTP_URL: ENV_OK.SMTP_URL, MAIL_FROM: ENV_OK.MAIL_FROM }, stored(), decrypt);
    expect(r).toMatchObject({ mode: "env", config: null, problem: "auth-url", appOrigin: null });
  });

  it("app mode: an enabled row with a readable password", () => {
    const r = resolveMailTransport(APP, stored(), decrypt);
    expect(r.mode).toBe("app");
    expect(r.config).toEqual({
      transport: { kind: "fields", host: "mail.firma.de", port: 587, security: "starttls", user: "zeit", password: "s3cret" },
      from: "Zeiterfassung <no-reply@firma.de>",
      appOrigin: "https://zeit.firma.de",
    });
  });

  it("app mode works without credentials", () => {
    const r = resolveMailTransport(APP, stored({ user: null, passwordEnc: null }), decrypt);
    expect(r.config?.transport).toMatchObject({ kind: "fields", user: null, password: null });
  });

  it("is off for no row, a disabled row, or a row of the wrong shape", () => {
    expect(resolveMailTransport(APP, null, decrypt)).toMatchObject({ mode: "off", config: null, problem: null });
    expect(resolveMailTransport(APP, stored({ enabled: false }), decrypt)).toMatchObject({ mode: "off", problem: null });
    expect(resolveMailTransport(APP, { enabled: true }, decrypt)).toMatchObject({ mode: "off", problem: "stored-invalid" });
    expect(resolveMailTransport(APP, "x", decrypt)).toMatchObject({ mode: "off", problem: "stored-invalid" });
  });

  it("a password sealed with another key is off and says so", () => {
    const other = deriveSecretKey({ AUTH_SECRET: "rotated" });
    const r = resolveMailTransport(APP, stored({ passwordEnc: seal("x", MAIL_PASSWORD_PURPOSE, other) }), decrypt);
    expect(r).toMatchObject({ mode: "app", config: null, problem: "key" });
  });

  it("a damaged password is off", () => {
    const r = resolveMailTransport(APP, stored({ passwordEnc: "v1.garbage" }), decrypt);
    expect(r).toMatchObject({ mode: "app", config: null, problem: "password" });
  });

  it("app mode needs a valid AUTH_URL", () => {
    expect(resolveMailTransport({}, stored(), decrypt)).toMatchObject({ mode: "app", config: null, problem: "auth-url" });
  });
});

describe("validateMailTransport", () => {
  const ok = { enabled: true, host: "mail.firma.de", port: "587", security: "starttls", user: " zeit ", from: "a@firma.de" };

  it("accepts a form and normalises it", () => {
    const r = validateMailTransport(ok);
    expect(r.success && r.data).toEqual({ ...ok, port: 587, user: "zeit" });
    const empty = validateMailTransport({ ...ok, user: "" });
    expect(empty.success && empty.data.user).toBeNull();
  });

  it("allows only the SMTP ports", () => {
    for (const port of ["25", "465", "587", "2525"]) expect(validateMailTransport({ ...ok, port }).success).toBe(true);
    for (const port of ["", "80", "22", "6379", "abc"]) expect(validateMailTransport({ ...ok, port }).success, port).toBe(false);
  });

  it("rejects hosts with a scheme, path, space or credentials", () => {
    for (const host of ["", "smtp://mail.firma.de", "mail.firma.de/x", "mail firma.de", "a@mail.firma.de", "mail.firma.de:25"]) {
      expect(validateMailTransport({ ...ok, host }).success, host).toBe(false);
    }
    for (const host of ["mail.firma.de", "10.0.0.5", "localhost", "::1", "2001:db8::1"]) {
      expect(validateMailTransport({ ...ok, host }).success, host).toBe(true);
    }
  });

  it("uses the sender rules of MAIL_FROM", () => {
    expect(validateMailTransport({ ...ok, from: "Zeit <no-reply@firma.de>" }).success).toBe(true);
    expect(validateMailTransport({ ...ok, from: "no-reply" }).success).toBe(false);
    expect(validateMailTransport({ ...ok, from: "a@b.de\nBcc: x@y.de" }).success).toBe(false);
  });

  it("rejects an unknown encryption and a multi-line user", () => {
    expect(validateMailTransport({ ...ok, security: "ssl" }).success).toBe(false);
    expect(validateMailTransport({ ...ok, user: "a\nb" }).success).toBe(false);
  });
});

describe("parseStoredMailTransport", () => {
  it("keeps the last test and drops a malformed one", () => {
    const at = "2026-08-01T10:00:00.000Z";
    expect(parseStoredMailTransport(stored({ lastTest: { at, result: "sent" } }))?.lastTest).toEqual({ at, result: "sent" });
    expect(parseStoredMailTransport(stored({ lastTest: 5 }))?.lastTest).toBeUndefined();
  });
});

describe("summarizeSmtpUrl", () => {
  it("shows host, port, security and user, never the password", () => {
    const s = summarizeSmtpUrl("smtps://us%40er:Zq9%24@mail.example.com");
    expect(s).toEqual({ host: "mail.example.com", port: 465, security: "tls", user: "us@er", passwordSet: true });
    expect(JSON.stringify(s)).not.toContain("Zq9");
    expect(summarizeSmtpUrl("smtp://mail.example.com")).toMatchObject({ port: 587, security: "starttls", user: null, passwordSet: false });
    expect(summarizeSmtpUrl("nope")).toBeNull();
  });
});

describe("appTransportOptions", () => {
  const base = { host: "mail.firma.de", port: 587, security: "starttls" as const, user: "zeit", password: "pw" };

  it("connects to the checked IP and verifies the certificate for the typed name", () => {
    const o = appTransportOptions(base, "93.184.216.34");
    expect(o).toMatchObject({ host: "93.184.216.34", port: 587, secure: false, requireTLS: true, ignoreTLS: false });
    expect(o.tls).toEqual({ servername: "mail.firma.de" });
    expect(o.auth).toEqual({ user: "zeit", pass: "pw" });
  });

  it("TLS is implicit, none never upgrades", () => {
    expect(appTransportOptions({ ...base, security: "tls", port: 465 }, "1.2.3.4")).toMatchObject({ secure: true, requireTLS: false });
    expect(appTransportOptions({ ...base, security: "none" }, "10.0.0.5")).toMatchObject({ secure: false, requireTLS: false, ignoreTLS: true });
  });

  it("sets no servername for an IP literal and no auth without credentials", () => {
    const o = appTransportOptions({ ...base, host: "10.0.0.5", user: null, password: null }, "10.0.0.5");
    expect(o.tls).toBeUndefined();
    expect(o.auth).toBeUndefined();
  });

  it("never disables certificate checks", () => {
    expect(JSON.stringify(appTransportOptions(base, "1.2.3.4"))).not.toContain("rejectUnauthorized");
  });
});

describe("mayReuseStoredPassword", () => {
  it("allows the stored password only for the same server", () => {
    expect(mayReuseStoredPassword({ host: "mail.firma.de" }, "Mail.Firma.de ")).toBe(true);
    expect(mayReuseStoredPassword({ host: "mail.firma.de" }, "mail.example.com")).toBe(false);
    expect(mayReuseStoredPassword(null, "mail.firma.de")).toBe(false);
  });
});

// ── Microsoft Graph ──────────────────────────────────────────────────────────

const TENANT = "11111111-2222-3333-4444-555555555555";
const CLIENT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
// Shape only: the real parsing is tested in graph-cert.test.ts.
const PEM = "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n-----BEGIN CERTIFICATE-----\nBBBB\n-----END CERTIFICATE-----\n";
const GRAPH_ENV = {
  ...APP,
  MAIL_FROM: "Zeiterfassung <no-reply@firma.de>",
  MAIL_GRAPH_TENANT_ID: TENANT,
  MAIL_GRAPH_CLIENT_ID: CLIENT,
  MAIL_GRAPH_CLIENT_SECRET: "s3cret",
};

describe("Graph environment", () => {
  it("is on with tenant, client, one secret and a sender", () => {
    expect(parseMailConfig(GRAPH_ENV)).toEqual({
      transport: { kind: "graph", tenantId: TENANT, clientId: CLIENT, credential: { type: "secret", secret: "s3cret" } },
      from: "Zeiterfassung <no-reply@firma.de>",
      appOrigin: "https://zeit.firma.de",
    });
    const { MAIL_GRAPH_CLIENT_SECRET: _drop, ...rest } = GRAPH_ENV;
    const cert = parseMailConfig({ ...rest, MAIL_GRAPH_CERTIFICATE: PEM });
    expect(cert?.transport).toMatchObject({ kind: "graph", credential: { type: "certificate", pem: PEM.trim() } });
  });

  it("accepts a domain as tenant and a certificate with literal \\n escapes", () => {
    const { MAIL_GRAPH_CLIENT_SECRET: _drop, ...rest } = GRAPH_ENV;
    const r = parseMailConfig({ ...rest, MAIL_GRAPH_TENANT_ID: "firma.onmicrosoft.com", MAIL_GRAPH_CERTIFICATE: PEM.trim().replace(/\n/g, "\\n") });
    expect(r?.transport).toMatchObject({ tenantId: "firma.onmicrosoft.com", credential: { type: "certificate", pem: PEM.trim() } });
  });

  it("any MAIL_GRAPH_* variable puts the environment in charge", () => {
    expect(envMailSet({ MAIL_GRAPH_TENANT_ID: TENANT })).toBe(true);
    expect(envMailSet({ MAIL_GRAPH_TENANT_ID: "  " })).toBe(false);
    expect(envMailSet({})).toBe(false);
    const r = resolveMailTransport({ ...APP, MAIL_GRAPH_CLIENT_ID: CLIENT }, graphRow(), decryptAny);
    expect(r).toMatchObject({ mode: "env", config: null, problem: "env-invalid" });
  });

  it("each invalid combination is off with a problem, never a fallback to the stored row", () => {
    const { MAIL_GRAPH_CLIENT_SECRET: secret, ...noSecret } = GRAPH_ENV;
    const invalid = [
      noSecret, // neither secret nor certificate
      { ...GRAPH_ENV, MAIL_GRAPH_CERTIFICATE: PEM }, // both
      { ...GRAPH_ENV, MAIL_GRAPH_TENANT_ID: "" },
      { ...GRAPH_ENV, MAIL_GRAPH_TENANT_ID: "not a tenant/../x" },
      { ...GRAPH_ENV, MAIL_GRAPH_CLIENT_ID: "nope" },
      { ...GRAPH_ENV, MAIL_FROM: undefined },
      { ...GRAPH_ENV, MAIL_FROM: "broken" },
      { ...noSecret, MAIL_GRAPH_CERTIFICATE: "not a pem" },
      { ...noSecret, MAIL_GRAPH_CERTIFICATE: "-----BEGIN CERTIFICATE-----\nBBBB\n-----END CERTIFICATE-----" },
      { ...GRAPH_ENV, MAIL_GRAPH_CLIENT_SECRET: `${secret}\nx` },
      { ...GRAPH_ENV, MAIL_GRAPH_CLIENT_SECRET: "x".repeat(513) },
    ];
    for (const env of invalid) {
      expect(resolveMailTransport(env, graphRow(), decryptAny)).toMatchObject({ mode: "env", config: null, problem: "env-invalid" });
    }
  });

  it("SMTP_URL together with MAIL_GRAPH_* is invalid, with its own problem", () => {
    const env = { ...GRAPH_ENV, SMTP_URL: "smtp://mail.example.com:587" };
    expect(parseMailConfig(env)).toBeNull();
    expect(resolveMailTransport(env, null, decryptAny)).toMatchObject({ mode: "env", config: null, problem: "env-both" });
    expect(resolveMailTransport({ ...env, MAIL_GRAPH_CLIENT_SECRET: undefined }, null, decryptAny).problem).toBe("env-both");
  });

  it("a valid Graph environment needs AUTH_URL and wins over a stored row", () => {
    expect(resolveMailTransport(GRAPH_ENV, stored(), decrypt)).toMatchObject({ mode: "env", problem: null });
    const { AUTH_URL: _drop, ...noAuth } = GRAPH_ENV;
    expect(resolveMailTransport(noAuth, null, decryptAny)).toMatchObject({ mode: "env", config: null, problem: "auth-url" });
  });
});

const graphKey = KEY;
const decryptAny = (sealed: string, purpose: string) => open(sealed, purpose, graphKey);

function graphRow(over: Record<string, unknown> = {}) {
  return {
    transport: "graph",
    enabled: true,
    tenantId: TENANT,
    clientId: CLIENT,
    credential: "secret",
    secretEnc: seal("s3cret", MAIL_GRAPH_PURPOSE, KEY),
    from: "Zeiterfassung <no-reply@firma.de>",
    ...over,
  };
}

describe("stored Graph rows", () => {
  it("a row without transport is SMTP, as written before Graph existed", () => {
    const row = parseStoredMailTransport(stored());
    expect(row).toMatchObject({ transport: "smtp", host: "mail.firma.de", port: 587 });
    expect(parseStoredMailTransport(stored({ transport: "smtp" }))?.transport).toBe("smtp");
  });

  it("parses a Graph row and keeps only its own fields", () => {
    const row = parseStoredMailTransport(graphRow({ host: "x", passwordEnc: "y", lastTest: { at: "2026-08-01T10:00:00.000Z", result: "sent" } }));
    expect(row).toEqual({
      transport: "graph",
      enabled: true,
      tenantId: TENANT,
      clientId: CLIENT,
      credential: "secret",
      secretEnc: expect.stringMatching(/^v1\./),
      from: "Zeiterfassung <no-reply@firma.de>",
      lastTest: { at: "2026-08-01T10:00:00.000Z", result: "sent" },
    });
  });

  it("rejects an unknown transport, a bad tenant or credential", () => {
    expect(parseStoredMailTransport(stored({ transport: "pigeon" }))).toBeNull();
    expect(parseStoredMailTransport(graphRow({ tenantId: "a/b" }))).toBeNull();
    expect(parseStoredMailTransport(graphRow({ credential: "password" }))).toBeNull();
    expect(parseStoredMailTransport(graphRow({ secretEnc: undefined }))?.transport).toBe("graph");
  });

  it("resolves to a Graph transport with the decrypted secret", () => {
    const r = resolveMailTransport(APP, graphRow(), decryptAny);
    expect(r.config).toEqual({
      transport: { kind: "graph", tenantId: TENANT, clientId: CLIENT, credential: { type: "secret", secret: "s3cret" } },
      from: "Zeiterfassung <no-reply@firma.de>",
      appOrigin: "https://zeit.firma.de",
    });
    const cert = resolveMailTransport(
      APP,
      graphRow({ credential: "certificate", secretEnc: seal(PEM, MAIL_GRAPH_PURPOSE, KEY) }),
      decryptAny,
    );
    expect(cert.config?.transport).toMatchObject({ credential: { type: "certificate", pem: PEM.trim() } });
  });

  it("a Graph secret is bound to its own purpose", () => {
    const r = resolveMailTransport(APP, graphRow({ secretEnc: seal("x", MAIL_PASSWORD_PURPOSE, KEY) }), decryptAny);
    expect(r).toMatchObject({ mode: "app", config: null, problem: "password" });
  });

  it("is off when the secret is missing, sealed with another key, or the row disabled", () => {
    expect(resolveMailTransport(APP, graphRow({ secretEnc: null }), decryptAny)).toMatchObject({ config: null, problem: "secret" });
    const other = deriveSecretKey({ AUTH_SECRET: "rotated" });
    expect(resolveMailTransport(APP, graphRow({ secretEnc: seal("x", MAIL_GRAPH_PURPOSE, other) }), decryptAny)).toMatchObject({
      config: null,
      problem: "key",
    });
    expect(resolveMailTransport(APP, graphRow({ enabled: false, secretEnc: null }), decryptAny)).toMatchObject({ mode: "off", problem: null });
  });
});

describe("mayReuseStoredGraphSecret", () => {
  const row = { transport: "graph" as const, tenantId: TENANT, clientId: CLIENT, credential: "secret" as const };
  const same = { tenantId: TENANT, clientId: CLIENT, credential: "secret" as const };

  it("only for the same tenant, client and credential type", () => {
    expect(mayReuseStoredGraphSecret(row, same)).toBe(true);
    expect(mayReuseStoredGraphSecret(row, { ...same, tenantId: TENANT.toUpperCase() })).toBe(true);
    expect(mayReuseStoredGraphSecret(row, { ...same, clientId: CLIENT.toUpperCase() })).toBe(true);
    expect(mayReuseStoredGraphSecret(row, { ...same, tenantId: "11111111-2222-3333-4444-555555555556" })).toBe(false);
    expect(mayReuseStoredGraphSecret(row, { ...same, clientId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeef" })).toBe(false);
    expect(mayReuseStoredGraphSecret(row, { ...same, credential: "certificate" })).toBe(false);
  });

  it("never from an SMTP row or no row", () => {
    expect(mayReuseStoredGraphSecret({ transport: "smtp" }, same)).toBe(false);
    expect(mayReuseStoredGraphSecret(null, same)).toBe(false);
    expect(mayReuseStoredPassword({ transport: "graph" }, "mail.firma.de")).toBe(false);
  });
});

describe("validateGraphTransport", () => {
  const ok = { enabled: true, tenantId: ` ${TENANT} `, clientId: CLIENT, credential: "certificate", from: "a@firma.de" };

  it("accepts a GUID or a domain as tenant and trims", () => {
    const r = validateGraphTransport(ok);
    expect(r.success && r.data.tenantId).toBe(TENANT);
    for (const tenantId of ["firma.onmicrosoft.com", "Firma.de"]) expect(validateGraphTransport({ ...ok, tenantId }).success, tenantId).toBe(true);
  });

  it("rejects anything that could change the token URL", () => {
    for (const tenantId of ["", "firma", "a/b.de", "firma.de/x", "firma.de?x=1", "a b.de", "..", "evil.com@x.de", TENANT.slice(1)]) {
      expect(validateGraphTransport({ ...ok, tenantId }).success, tenantId).toBe(false);
    }
  });

  it("needs a GUID as client, a known credential and a valid sender", () => {
    expect(validateGraphTransport({ ...ok, clientId: "app" }).success).toBe(false);
    expect(validateGraphTransport({ ...ok, credential: "password" }).success).toBe(false);
    expect(validateGraphTransport({ ...ok, from: "no-reply" }).success).toBe(false);
    expect(validateGraphTransport({ ...ok, from: "Zeit <no-reply@firma.de>" }).success).toBe(true);
  });
});

describe("validGraphSecret", () => {
  it("client secret: 1 to 512 characters without line breaks or NUL", () => {
    expect(validGraphSecret("secret", "abc~DEF.123")).toBe(true);
    expect(validGraphSecret("secret", "")).toBe(false);
    expect(validGraphSecret("secret", "x".repeat(512))).toBe(true);
    expect(validGraphSecret("secret", "x".repeat(513))).toBe(false);
    for (const bad of ["a\nb", "a\rb", "a\0b"]) expect(validGraphSecret("secret", bad)).toBe(false);
  });

  it("certificate: a PEM with a private key and a certificate", () => {
    expect(validGraphSecret("certificate", PEM)).toBe(true);
    expect(validGraphSecret("certificate", PEM.trim().replace(/\n/g, "\\n"))).toBe(true);
    expect(validGraphSecret("certificate", "secret")).toBe(false);
    expect(validGraphSecret("certificate", PEM.split("-----BEGIN CERTIFICATE-----")[0]!)).toBe(false);
  });
});

describe("sender helpers", () => {
  it("splits address and display name", () => {
    expect(senderAddress("no-reply@firma.de")).toBe("no-reply@firma.de");
    expect(senderAddress("Zeiterfassung <no-reply@firma.de>")).toBe("no-reply@firma.de");
    expect(senderName("Zeiterfassung <no-reply@firma.de>")).toBe("Zeiterfassung");
    expect(senderName('"Zeit, Erfassung" <no-reply@firma.de>')).toBe("Zeit, Erfassung");
    expect(senderName("no-reply@firma.de")).toBeNull();
    expect(senderName("<no-reply@firma.de>")).toBeNull();
  });

  it("normalizePem turns literal \\n into newlines", () => {
    expect(normalizePem("a\\nb\\r\\nc")).toBe("a\nb\nc");
    expect(normalizePem("  a\r\nb  ")).toBe("a\nb");
  });
});
