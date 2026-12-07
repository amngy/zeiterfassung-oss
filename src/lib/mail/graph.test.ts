import { constants, createPublicKey, verify, X509Certificate } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphTransport } from "./config";
import {
  clearGraphTokenCache,
  getGraphToken,
  GraphMailError,
  graphSendMail,
  sendMailBody,
  sendMailUrl,
  tokenForm,
} from "./graph";

// TEST FIXTURE ONLY: throwaway self-signed RSA 2048 key and certificate, see
// graph-cert.test.ts. Protects nothing.
const PEM = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQCbuYFl25GSUN4J
KkoHUEoME5xM0L1asOkgi+13KmjlcjgBY0xteARQK8ZqJL4u6D5O1y5STgGBHrqN
1zSHnXCwWwUiZZ+dYOvBsZqlr2wLJ90CmKkaaNq50TKPH/AhS1ExLA/WvbJDxhsk
MazKLm032i2JUH7UQL4HAp0/PP3jSLqx9KdVujUwN69pRXiFNzMjjOS/+LzOT+Xd
NLj3JMwGePQ/2NJDRmmVfIWd2zXPH3efyRpB8wq9RVmWqsL/rHAk7ahiZi+Vwi4/
S3GTJJazWH1Np/uAc/d9JfoF5lOLab4cgwQFw+pQYKUfXRL5rqIf4d1yg4IGCBGT
I87/eEyTAgMBAAECggEAAQsKEduZqwg9pIQTAN+Jz3DmMCGJ0yyyMxSc35p6H2dX
drLqlSUjqkHQz281kuzdVfvdBJIfMnU5PK//WxUz5wqFC0jw+8XlbmO5LHjzWVPI
CDdrkpC3Pl1nYEwPeLmfbpvj80VMB2YxUlm+1Y/gDWq5uVy/rL5OR4+96+mFrdsR
L/fhhXHujs9m8LXm9WU9gm8uJhfzaQiARQgJsPzWgpJZwdmVgphTbTUeBDx+M9bk
kbIBmyqj+khlM2fR9QSPDF2I+2jKDly+zizE5Y8xTvW7fLbLIvCTYQf9ozXsa2hv
M+SIYu57/tMAuoYGUMsdCvsPo59lFxsFdCRsz/QUOQKBgQDN//cuXziLBLPTqJZR
0smW3exVRFULMtDoQNABOo+7kguX5eMHqxuREwG0JiwtBj76857qepY59hDzG7i7
ULpM8Uyi1a3mcELos7LV5APoYpWdUs9LZ4PJ+pFFuuw9gFJRlpSYm9V2gC/uxL2A
ZcTseqGEHQj2gEOfkwoax8uXLwKBgQDBhaGiLQ7IpNUPljTiS63Px0QVckBD/Fl+
LNVtFFQLjQAfAR+RV4i4IDHLbg5p+c4r2xBaP1imQN063FF0PhkraPAgaB17NVua
JctMxKbhiw1BsApXnXrHsG7+PBI17EUi2zl7eJXbbs5r/OGPxKWTxK4znS98pvEF
cLfDKJOH3QKBgCE2/1z7v3sy0+fxy+L/kL+BouSQswGuPN7l7GP2VEyTHMluKLAI
19YJcYHhkcfktOzzsRDvmR9ZXJxGQP/64T8cvRWYTITWXwN0TgaM0FB87NDEFGZ9
F1PO0fOjUwoLkbpUBDujDMUhoBjoogF850aV80sA/3v3bG/jXoK46kvDAoGBAKNu
qpFewhR6+CCgturCBPjrjTkbcuC3lhCz5k6nk07p9kc42KMTLLhrIAJwYKXpPM/W
wpmk08YcE3mpJPUpmHILvndv1i3+YuzsrCOaFGF34GswM5vIuC86dpIowyxc7ApC
3+nBbbWSf6u9NfUHmtoPiRq3zanVBsmUZuzfMLDVAoGBAKV8G2DjPshkHPPz8EVv
LKbuTiiAj7Ytp0E0T41UW069mRNiP1ZBx6DrABHkIJ7wGuQ3S+/Z22aizpmumarx
QQhjm6Lmo0ygK4DaWbxQTjGr3CF7FbJT6rH+JNqLT/abETkW83jIKVRJnHDYTH73
/VOcvcaS8qyRrTekPB6E/m3Z
-----END PRIVATE KEY-----
-----BEGIN CERTIFICATE-----
MIIDHTCCAgWgAwIBAgIUUJSeSov1x2CWlxeR2F8vPWUJxywwDQYJKoZIhvcNAQEL
BQAwHTEbMBkGA1UEAwwSemVpdGVyZmFzc3VuZy10ZXN0MCAXDTI2MTIwNzIwNTc0
OFoYDzIxMjYxMTEzMjA1NzQ4WjAdMRswGQYDVQQDDBJ6ZWl0ZXJmYXNzdW5nLXRl
c3QwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQCbuYFl25GSUN4JKkoH
UEoME5xM0L1asOkgi+13KmjlcjgBY0xteARQK8ZqJL4u6D5O1y5STgGBHrqN1zSH
nXCwWwUiZZ+dYOvBsZqlr2wLJ90CmKkaaNq50TKPH/AhS1ExLA/WvbJDxhskMazK
Lm032i2JUH7UQL4HAp0/PP3jSLqx9KdVujUwN69pRXiFNzMjjOS/+LzOT+XdNLj3
JMwGePQ/2NJDRmmVfIWd2zXPH3efyRpB8wq9RVmWqsL/rHAk7ahiZi+Vwi4/S3GT
JJazWH1Np/uAc/d9JfoF5lOLab4cgwQFw+pQYKUfXRL5rqIf4d1yg4IGCBGTI87/
eEyTAgMBAAGjUzBRMB0GA1UdDgQWBBSkfHc5mZ35if6V2nMc66ANxgvP6DAfBgNV
HSMEGDAWgBSkfHc5mZ35if6V2nMc66ANxgvP6DAPBgNVHRMBAf8EBTADAQH/MA0G
CSqGSIb3DQEBCwUAA4IBAQBzUSuQCMLl1lpiNKuYpHgM6VFJQduF5yhtl09iye1g
b5kBmRy7yaQ0Q+i6Il1JDsQG06vz8pbHjEFLLAA4OCsH8YHOcekGatTWjLzLesSp
3dmZMUOCGfl1ebSnaeB1gehVUcB39Ssp6qE1tsUPZtSwxrd2BRsXZBMsyWWSaz+w
Wmd9nd59WAvy10d249uRxYpzlY/mwRuEzp6oHf7osK2wpRdZ0f5piW4OS5UTwSiB
dqiCHolfuVQwxQn4eP23PJErspvDzeNRJlV4vRLneJ/k0enH/Sp6ArtR0vdk6maI
UIdpBqKQAUZqM2KPtgKRw7VgTOtbctptm3EyIzsXHAQf
-----END CERTIFICATE-----
`;
const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIDHTCCAgWgAwIBAgIUUJSeSov1x2CWlxeR2F8vPWUJxywwDQYJKoZIhvcNAQEL
BQAwHTEbMBkGA1UEAwwSemVpdGVyZmFzc3VuZy10ZXN0MCAXDTI2MTIwNzIwNTc0
OFoYDzIxMjYxMTEzMjA1NzQ4WjAdMRswGQYDVQQDDBJ6ZWl0ZXJmYXNzdW5nLXRl
c3QwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQCbuYFl25GSUN4JKkoH
UEoME5xM0L1asOkgi+13KmjlcjgBY0xteARQK8ZqJL4u6D5O1y5STgGBHrqN1zSH
nXCwWwUiZZ+dYOvBsZqlr2wLJ90CmKkaaNq50TKPH/AhS1ExLA/WvbJDxhskMazK
Lm032i2JUH7UQL4HAp0/PP3jSLqx9KdVujUwN69pRXiFNzMjjOS/+LzOT+XdNLj3
JMwGePQ/2NJDRmmVfIWd2zXPH3efyRpB8wq9RVmWqsL/rHAk7ahiZi+Vwi4/S3GT
JJazWH1Np/uAc/d9JfoF5lOLab4cgwQFw+pQYKUfXRL5rqIf4d1yg4IGCBGTI87/
eEyTAgMBAAGjUzBRMB0GA1UdDgQWBBSkfHc5mZ35if6V2nMc66ANxgvP6DAfBgNV
HSMEGDAWgBSkfHc5mZ35if6V2nMc66ANxgvP6DAPBgNVHRMBAf8EBTADAQH/MA0G
CSqGSIb3DQEBCwUAA4IBAQBzUSuQCMLl1lpiNKuYpHgM6VFJQduF5yhtl09iye1g
b5kBmRy7yaQ0Q+i6Il1JDsQG06vz8pbHjEFLLAA4OCsH8YHOcekGatTWjLzLesSp
3dmZMUOCGfl1ebSnaeB1gehVUcB39Ssp6qE1tsUPZtSwxrd2BRsXZBMsyWWSaz+w
Wmd9nd59WAvy10d249uRxYpzlY/mwRuEzp6oHf7osK2wpRdZ0f5piW4OS5UTwSiB
dqiCHolfuVQwxQn4eP23PJErspvDzeNRJlV4vRLneJ/k0enH/Sp6ArtR0vdk6maI
UIdpBqKQAUZqM2KPtgKRw7VgTOtbctptm3EyIzsXHAQf
-----END CERTIFICATE-----
`;

const TENANT = "11111111-2222-3333-4444-555555555555";
const CLIENT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const SECRET: GraphTransport = { kind: "graph", tenantId: TENANT, clientId: CLIENT, credential: { type: "secret", secret: "s3cret" } };
const CERT: GraphTransport = { kind: "graph", tenantId: TENANT, clientId: CLIENT, credential: { type: "certificate", pem: PEM } };
const FROM = "Zeiterfassung <no-reply@firma.de>";
const MAIL = { to: "anna@firma.de", subject: "Betreff", text: "Hallo" };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const tokenOk = (expires_in = 3600) => json(200, { access_token: "tok-1", token_type: "Bearer", expires_in });
const accepted = () => new Response(null, { status: 202 });

/** A fetch that answers by URL, like the two Microsoft hosts. */
function fakeFetch(token: () => Response, send: () => Response) {
  return vi.fn(async (url: string | URL | Request) => (String(url).includes("login.microsoftonline.com") ? token() : send()));
}

const calls = (f: ReturnType<typeof fakeFetch>, host: string) =>
  f.mock.calls.filter((c) => String(c[0]).includes(host)) as unknown as [string, RequestInit][];

beforeEach(() => clearGraphTokenCache());

describe("tokenForm", () => {
  it("sends the client secret", () => {
    const form = tokenForm(SECRET);
    expect(Object.fromEntries(form)).toEqual({
      grant_type: "client_credentials",
      client_id: CLIENT,
      scope: "https://graph.microsoft.com/.default",
      client_secret: "s3cret",
    });
  });

  it("sends a client assertion instead of a secret for a certificate", () => {
    const form = tokenForm(CERT, "a.b.c");
    expect(Object.fromEntries(form)).toEqual({
      grant_type: "client_credentials",
      client_id: CLIENT,
      scope: "https://graph.microsoft.com/.default",
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: "a.b.c",
    });
  });
});

describe("sendMailUrl and body", () => {
  it("puts the URL-encoded address of the sender into the path", () => {
    expect(sendMailUrl("no-reply@firma.de")).toBe("https://graph.microsoft.com/v1.0/users/no-reply%40firma.de/sendMail");
    expect(sendMailUrl(FROM)).toBe("https://graph.microsoft.com/v1.0/users/no-reply%40firma.de/sendMail");
    expect(sendMailUrl("a/b@firma.de")).toContain("a%2Fb%40firma.de");
  });

  it("builds a plain-text message that is not kept in Sent Items", () => {
    expect(sendMailBody(FROM, MAIL)).toEqual({
      message: {
        subject: "Betreff",
        body: { contentType: "Text", content: "Hallo" },
        from: { emailAddress: { address: "no-reply@firma.de", name: "Zeiterfassung" } },
        toRecipients: [{ emailAddress: { address: "anna@firma.de" } }],
      },
      saveToSentItems: false,
    });
  });

  it("omits the name without one and the attachments when there are none", () => {
    const body = sendMailBody("no-reply@firma.de", { ...MAIL, attachments: [] });
    expect(body.message.from).toEqual({ emailAddress: { address: "no-reply@firma.de" } });
    expect(body.message).not.toHaveProperty("attachments");
  });

  it("attaches files as base64", () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff]);
    const body = sendMailBody(FROM, { ...MAIL, attachments: [{ filename: "Hinweis.pdf", content: bytes, contentType: "application/pdf" }] });
    expect(body.message.attachments).toEqual([
      {
        "@odata.type": "#microsoft.graph.fileAttachment",
        name: "Hinweis.pdf",
        contentType: "application/pdf",
        contentBytes: Buffer.from(bytes).toString("base64"),
      },
    ]);
  });
});

describe("getGraphToken", () => {
  it("posts a form to the tenant's token endpoint with a timeout", async () => {
    const f = fakeFetch(() => tokenOk(), accepted);
    expect(await getGraphToken(SECRET, f as unknown as typeof fetch)).toBe("tok-1");
    const [url, init] = calls(f, "login.microsoftonline.com")[0]!;
    expect(url).toBe(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(Object.fromEntries(init.body as URLSearchParams)).toMatchObject({ client_secret: "s3cret", client_id: CLIENT });
  });

  it("signs an assertion for a certificate that verifies with the certificate", async () => {
    const f = fakeFetch(() => tokenOk(), accepted);
    await getGraphToken(CERT, f as unknown as typeof fetch);
    const form = Object.fromEntries(calls(f, "login")[0]![1].body as URLSearchParams);
    expect(form).not.toHaveProperty("client_secret");
    expect(form.client_assertion_type).toBe("urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
    const [h, p, sig] = form.client_assertion!.split(".") as [string, string, string];
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toMatchObject({ alg: "PS256" });
    const publicKey = createPublicKey(new X509Certificate(TEST_CERT).publicKey.export({ type: "spki", format: "pem" }));
    expect(
      verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(sig, "base64url")),
    ).toBe(true);
  });

  it("caches the token until five minutes before it expires", async () => {
    const f = fakeFetch(() => tokenOk(3600), accepted);
    const t0 = 1_000_000;
    await getGraphToken(SECRET, f as unknown as typeof fetch, t0);
    await getGraphToken(SECRET, f as unknown as typeof fetch, t0 + 3000 * 1000);
    expect(calls(f, "login")).toHaveLength(1);
    await getGraphToken(SECRET, f as unknown as typeof fetch, t0 + 3300 * 1000);
    expect(calls(f, "login")).toHaveLength(2);
  });

  it("does not share a token between credentials", async () => {
    const f = fakeFetch(() => tokenOk(), accepted);
    await getGraphToken(SECRET, f as unknown as typeof fetch);
    await getGraphToken({ ...SECRET, credential: { type: "secret", secret: "other" } }, f as unknown as typeof fetch);
    expect(calls(f, "login")).toHaveLength(2);
  });

  it("maps an OAuth error to a GraphMailError with status and code only", async () => {
    const f = fakeFetch(
      () => json(401, { error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret for anna@firma.de", error_codes: [7000215] }),
      accepted,
    );
    const err = await getGraphToken(SECRET, f as unknown as typeof fetch).catch((e) => e);
    expect(err).toBeInstanceOf(GraphMailError);
    expect(err).toMatchObject({ stage: "token", status: 401, code: "AADSTS7000215" });
    expect(err.message).not.toContain("anna@firma.de");
    const plain = fakeFetch(() => json(400, { error: "unauthorized_client" }), accepted);
    expect(await getGraphToken(SECRET, plain as unknown as typeof fetch).catch((e) => e)).toMatchObject({ status: 400, code: "unauthorized_client" });
  });

  it("maps a network failure and a timeout to a code without a status", async () => {
    const down = vi.fn(async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
    });
    expect(await getGraphToken(SECRET, down as unknown as typeof fetch).catch((e) => e)).toMatchObject({ stage: "token", status: null, code: "ENOTFOUND" });
    const slow = vi.fn(async () => {
      throw new DOMException("timed out", "TimeoutError");
    });
    expect(await getGraphToken(SECRET, slow as unknown as typeof fetch).catch((e) => e)).toMatchObject({ status: null, code: "ETIMEDOUT" });
  });

  it("an unusable certificate fails before any request", async () => {
    const f = fakeFetch(() => tokenOk(), accepted);
    const bad: GraphTransport = { ...CERT, credential: { type: "certificate", pem: "nope" } };
    expect(await getGraphToken(bad, f as unknown as typeof fetch).catch((e) => e)).toMatchObject({ stage: "token", code: "invalid_certificate" });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("graphSendMail", () => {
  it("posts to the sender's sendMail with the bearer token and accepts 202", async () => {
    const f = fakeFetch(() => tokenOk(), accepted);
    await graphSendMail(SECRET, FROM, MAIL, f as unknown as typeof fetch);
    const [url, init] = calls(f, "graph.microsoft.com")[0]!;
    expect(url).toBe("https://graph.microsoft.com/v1.0/users/no-reply%40firma.de/sendMail");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer tok-1", "Content-Type": "application/json" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toEqual(sendMailBody(FROM, MAIL));
  });

  it("a second send reuses the token", async () => {
    const f = fakeFetch(() => tokenOk(), accepted);
    await graphSendMail(SECRET, FROM, MAIL, f as unknown as typeof fetch);
    await graphSendMail(SECRET, FROM, MAIL, f as unknown as typeof fetch);
    expect(calls(f, "login")).toHaveLength(1);
    expect(calls(f, "graph.microsoft.com")).toHaveLength(2);
  });

  it("maps a Graph error to stage, status and error.code, never the message", async () => {
    const f = fakeFetch(() => tokenOk(), () =>
      json(403, { error: { code: "ErrorAccessDenied", message: "Access to OData is disabled for anna@firma.de" } }),
    );
    const err = await graphSendMail(SECRET, FROM, MAIL, f as unknown as typeof fetch).catch((e) => e);
    expect(err).toBeInstanceOf(GraphMailError);
    expect(err).toMatchObject({ stage: "send", status: 403, code: "ErrorAccessDenied" });
    expect(err.message).not.toContain("anna@firma.de");
  });

  it("an answer without a JSON body is still an error", async () => {
    const f = fakeFetch(() => tokenOk(), () => new Response("<html>", { status: 502 }));
    expect(await graphSendMail(SECRET, FROM, MAIL, f as unknown as typeof fetch).catch((e) => e)).toMatchObject({ stage: "send", status: 502, code: "unknown" });
  });

  it("a token failure surfaces as the token stage and nothing is sent", async () => {
    const f = fakeFetch(() => json(400, { error: "invalid_request", error_codes: [90002] }), accepted);
    expect(await graphSendMail(SECRET, FROM, MAIL, f as unknown as typeof fetch).catch((e) => e)).toMatchObject({ stage: "token", code: "AADSTS90002" });
    expect(calls(f, "graph.microsoft.com")).toHaveLength(0);
  });

  it("retries once with a fresh token after a 401", async () => {
    let sends = 0;
    let tokenCalls = 0;
    const f = fakeFetch(
      () => json(200, { access_token: `tok-${++tokenCalls}`, expires_in: 3600 }),
      () => (++sends === 1 ? json(401, { error: { code: "InvalidAuthenticationToken" } }) : accepted()),
    );
    await graphSendMail(SECRET, FROM, MAIL, f as unknown as typeof fetch);
    expect(tokenCalls).toBe(2);
    expect(calls(f, "graph.microsoft.com")[1]![1].headers).toMatchObject({ Authorization: "Bearer tok-2" });
  });

  it("gives up after the second 401", async () => {
    const f = fakeFetch(() => tokenOk(), () => json(401, { error: { code: "InvalidAuthenticationToken" } }));
    expect(await graphSendMail(SECRET, FROM, MAIL, f as unknown as typeof fetch).catch((e) => e)).toMatchObject({ stage: "send", status: 401 });
    expect(calls(f, "graph.microsoft.com")).toHaveLength(2);
  });

  it("maps a network failure on send", async () => {
    const f = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("login.")) return tokenOk();
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    });
    expect(await graphSendMail(SECRET, FROM, MAIL, f as unknown as typeof fetch).catch((e) => e)).toMatchObject({ stage: "send", status: null, code: "ECONNRESET" });
  });
});
