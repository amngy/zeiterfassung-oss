import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  AUTOREPLY_GOOGLE_PURPOSE,
  AUTOREPLY_GRAPH_PURPOSE,
  envAutoReplySet,
  parseEnvAutoReply,
  parseServiceAccount,
  parseStoredAutoReply,
  resolveAutoReplyConfig,
} from "./config";
import { deriveSecretKey, open, seal } from "@/lib/secret-box";

const TENANT = "11111111-2222-3333-4444-555555555555";
const CLIENT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const PEM = `-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n-----BEGIN CERTIFICATE-----\nBBBB\n-----END CERTIFICATE-----`;

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KEY_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const SA_JSON = JSON.stringify({ type: "service_account", client_email: "app@proj.iam.gserviceaccount.com", private_key: KEY_PEM });

const key = deriveSecretKey({ AUTH_SECRET: "test-secret-test-secret-test-secret" });
const otherKey = deriveSecretKey({ AUTH_SECRET: "another-secret-another-secret-xx" });
const decrypt = (sealed: string, purpose: string) => open(sealed, purpose, key);

describe("envAutoReplySet", () => {
  it("is set by any AUTOREPLY_ variable with a value", () => {
    expect(envAutoReplySet({})).toBe(false);
    expect(envAutoReplySet({ AUTOREPLY_PROVIDER: "  " })).toBe(false);
    expect(envAutoReplySet({ AUTOREPLY_PROVIDER: "off" })).toBe(true);
    expect(envAutoReplySet({ AUTOREPLY_GRAPH_TENANT_ID: TENANT })).toBe(true);
    expect(envAutoReplySet({ MAIL_GRAPH_TENANT_ID: TENANT })).toBe(false);
  });
});

describe("parseEnvAutoReply", () => {
  it("off is a valid answer", () => {
    expect(parseEnvAutoReply({ AUTOREPLY_PROVIDER: "off" })).toEqual({ ok: true, config: null });
    expect(parseEnvAutoReply({ AUTOREPLY_PROVIDER: " OFF " })).toEqual({ ok: true, config: null });
  });

  it("other variables without a provider are invalid", () => {
    expect(parseEnvAutoReply({ AUTOREPLY_GRAPH_TENANT_ID: TENANT })).toEqual({ ok: false, problem: "env-invalid" });
    expect(parseEnvAutoReply({ AUTOREPLY_PROVIDER: "smoke-signals" })).toEqual({ ok: false, problem: "env-invalid" });
  });

  it("graph with its own variables and a secret", () => {
    const r = parseEnvAutoReply({
      AUTOREPLY_PROVIDER: "graph",
      AUTOREPLY_GRAPH_TENANT_ID: TENANT,
      AUTOREPLY_GRAPH_CLIENT_ID: CLIENT,
      AUTOREPLY_GRAPH_CLIENT_SECRET: "s3cret",
    });
    expect(r).toEqual({ ok: true, config: { kind: "graph", tenantId: TENANT, clientId: CLIENT, credential: { type: "secret", secret: "s3cret" } } });
  });

  it("graph with a certificate (literal \\n accepted)", () => {
    const r = parseEnvAutoReply({
      AUTOREPLY_PROVIDER: "graph",
      AUTOREPLY_GRAPH_TENANT_ID: TENANT,
      AUTOREPLY_GRAPH_CLIENT_ID: CLIENT,
      AUTOREPLY_GRAPH_CERTIFICATE: PEM.replace(/\n/g, "\\n"),
    });
    expect(r.ok && r.config?.kind === "graph" && r.config.credential.type === "certificate").toBe(true);
  });

  it("graph needs exactly one of secret and certificate", () => {
    const base = { AUTOREPLY_PROVIDER: "graph", AUTOREPLY_GRAPH_TENANT_ID: TENANT, AUTOREPLY_GRAPH_CLIENT_ID: CLIENT };
    expect(parseEnvAutoReply(base)).toEqual({ ok: false, problem: "env-invalid" });
    expect(parseEnvAutoReply({ ...base, AUTOREPLY_GRAPH_CLIENT_SECRET: "x", AUTOREPLY_GRAPH_CERTIFICATE: PEM })).toEqual({ ok: false, problem: "env-invalid" });
  });

  it("graph rejects a bad tenant or client", () => {
    const base = { AUTOREPLY_PROVIDER: "graph", AUTOREPLY_GRAPH_CLIENT_SECRET: "x" };
    expect(parseEnvAutoReply({ ...base, AUTOREPLY_GRAPH_TENANT_ID: "../x", AUTOREPLY_GRAPH_CLIENT_ID: CLIENT }).ok).toBe(false);
    expect(parseEnvAutoReply({ ...base, AUTOREPLY_GRAPH_TENANT_ID: TENANT, AUTOREPLY_GRAPH_CLIENT_ID: "nope" }).ok).toBe(false);
  });

  it("graph falls back to the MAIL_GRAPH_* values when no AUTOREPLY_GRAPH_* is set", () => {
    const r = parseEnvAutoReply({
      AUTOREPLY_PROVIDER: "graph",
      MAIL_FROM: "Zeit <no-reply@firma.de>",
      MAIL_GRAPH_TENANT_ID: TENANT,
      MAIL_GRAPH_CLIENT_ID: CLIENT,
      MAIL_GRAPH_CLIENT_SECRET: "mailsecret",
    });
    expect(r).toEqual({
      ok: true,
      config: { kind: "graph", tenantId: TENANT, clientId: CLIENT, credential: { type: "secret", secret: "mailsecret" } },
      graphFromMail: true,
    });
  });

  it("no fallback when SMTP is what the mail uses, or when an AUTOREPLY_GRAPH_* value exists", () => {
    expect(parseEnvAutoReply({ AUTOREPLY_PROVIDER: "graph", MAIL_FROM: "a@firma.de", SMTP_URL: "smtp://x" })).toEqual({ ok: false, problem: "env-invalid" });
    expect(
      parseEnvAutoReply({
        AUTOREPLY_PROVIDER: "graph",
        AUTOREPLY_GRAPH_TENANT_ID: TENANT,
        MAIL_FROM: "a@firma.de",
        MAIL_GRAPH_TENANT_ID: TENANT,
        MAIL_GRAPH_CLIENT_ID: CLIENT,
        MAIL_GRAPH_CLIENT_SECRET: "x",
      }),
    ).toEqual({ ok: false, problem: "env-invalid" });
  });

  it("google needs a service account key", () => {
    expect(parseEnvAutoReply({ AUTOREPLY_PROVIDER: "google" })).toEqual({ ok: false, problem: "env-invalid" });
    const r = parseEnvAutoReply({ AUTOREPLY_PROVIDER: "google", AUTOREPLY_GOOGLE_SERVICE_ACCOUNT: SA_JSON });
    expect(r.ok && r.config?.kind === "google" && r.config.clientEmail).toBe("app@proj.iam.gserviceaccount.com");
  });

  it("fake only with AUTOREPLY_FAKE=1", () => {
    expect(parseEnvAutoReply({ AUTOREPLY_PROVIDER: "fake" })).toEqual({ ok: false, problem: "fake-forbidden" });
    expect(parseEnvAutoReply({ AUTOREPLY_PROVIDER: "fake", AUTOREPLY_FAKE: "0" })).toEqual({ ok: false, problem: "fake-forbidden" });
    expect(parseEnvAutoReply({ AUTOREPLY_PROVIDER: "fake", AUTOREPLY_FAKE: "1" })).toEqual({ ok: true, config: { kind: "fake" } });
  });
});

describe("parseServiceAccount", () => {
  it("reads client_email and private_key", () => {
    const a = parseServiceAccount(SA_JSON);
    expect(a?.clientEmail).toBe("app@proj.iam.gserviceaccount.com");
    expect(a?.privateKey).toContain("BEGIN PRIVATE KEY");
  });
  it("rejects anything else", () => {
    expect(parseServiceAccount("")).toBeNull();
    expect(parseServiceAccount("{")).toBeNull();
    expect(parseServiceAccount("[]")).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ client_email: "x", private_key: KEY_PEM }))).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ client_email: "a@b.de", private_key: "nope" }))).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ client_email: "a@b.de" }))).toBeNull();
    expect(parseServiceAccount("x".repeat(20_000))).toBeNull();
  });
});

describe("stored row", () => {
  const graphRow = { provider: "graph", enabled: true, tenantId: TENANT, clientId: CLIENT, credential: "secret", secretEnc: "v1.x" };

  it("parses graph and google rows", () => {
    expect(parseStoredAutoReply(graphRow)).toMatchObject({ provider: "graph", enabled: true, tenantId: TENANT, secretEnc: "v1.x" });
    expect(parseStoredAutoReply({ provider: "google", enabled: true, clientEmail: "a@b.de", serviceAccountEnc: "v1.y" })).toMatchObject({
      provider: "google",
      clientEmail: "a@b.de",
    });
  });
  it("rejects unknown shapes", () => {
    expect(parseStoredAutoReply(null)).toBeNull();
    expect(parseStoredAutoReply({ provider: "smtp" })).toBeNull();
    expect(parseStoredAutoReply({ ...graphRow, tenantId: "../" })).toBeNull();
    expect(parseStoredAutoReply({ provider: "google", enabled: true })).toBeNull();
  });
});

describe("resolveAutoReplyConfig", () => {
  const sealedGraph = seal("topsecret", AUTOREPLY_GRAPH_PURPOSE, key);
  const row = { provider: "graph", enabled: true, tenantId: TENANT, clientId: CLIENT, credential: "secret", secretEnc: sealedGraph };

  it("nothing configured: off", () => {
    expect(resolveAutoReplyConfig({}, null, decrypt)).toEqual({ mode: "off", config: null, problem: null });
  });

  it("an enabled stored row whose secret can be read", () => {
    const r = resolveAutoReplyConfig({}, row, decrypt);
    expect(r.mode).toBe("app");
    expect(r.config).toEqual({ kind: "graph", tenantId: TENANT, clientId: CLIENT, credential: { type: "secret", secret: "topsecret" } });
  });

  it("a disabled row is off", () => {
    expect(resolveAutoReplyConfig({}, { ...row, enabled: false }, decrypt)).toEqual({ mode: "off", config: null, problem: null });
  });

  it("the environment wins as a whole block, even when invalid", () => {
    const r = resolveAutoReplyConfig({ AUTOREPLY_PROVIDER: "graph" }, row, decrypt);
    expect(r).toEqual({ mode: "env", config: null, problem: "env-invalid" });
    expect(resolveAutoReplyConfig({ AUTOREPLY_PROVIDER: "off" }, row, decrypt)).toEqual({ mode: "env", config: null, problem: null });
  });

  it("a secret sealed with another key", () => {
    const other = seal("x", AUTOREPLY_GRAPH_PURPOSE, otherKey);
    expect(resolveAutoReplyConfig({}, { ...row, secretEnc: other }, decrypt)).toMatchObject({ config: null, problem: "key" });
  });

  it("a secret sealed for another purpose cannot be moved here", () => {
    const wrongPurpose = seal("x", "zeiterfassung:setting:mailTransport:graphSecret:v1", key);
    expect(resolveAutoReplyConfig({}, { ...row, secretEnc: wrongPurpose }, decrypt)).toMatchObject({ config: null, problem: "unreadable" });
  });

  it("an enabled row without a secret", () => {
    expect(resolveAutoReplyConfig({}, { ...row, secretEnc: null }, decrypt)).toMatchObject({ config: null, problem: "secret" });
  });

  it("a stored Google key", () => {
    const g = { provider: "google", enabled: true, clientEmail: "app@proj.iam.gserviceaccount.com", serviceAccountEnc: seal(SA_JSON, AUTOREPLY_GOOGLE_PURPOSE, key) };
    const r = resolveAutoReplyConfig({}, g, decrypt);
    expect(r.config?.kind).toBe("google");
  });

  it("a row of an unexpected shape", () => {
    expect(resolveAutoReplyConfig({}, { provider: "x" }, decrypt)).toMatchObject({ config: null, problem: "stored-invalid" });
  });
});
