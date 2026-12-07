import { createHash, createPublicKey, constants, generateKeyPairSync, verify, X509Certificate } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  certificateExpiry,
  clientAssertion,
  inspectGraphCertificate,
  parseGraphCertificate,
  tokenUrl,
} from "./graph-cert";

// TEST FIXTURE ONLY: a throwaway self-signed RSA 2048 key and certificate
// (CN=zeiterfassung-test, valid 100 years), generated with
//   openssl req -x509 -newkey rsa:2048 -nodes -keyout k.pem -out c.pem -days 36500 -subj /CN=zeiterfassung-test
// It protects nothing and is used nowhere.
const TEST_KEY = `-----BEGIN PRIVATE KEY-----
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
const PEM = TEST_KEY + TEST_CERT;

const TENANT = "11111111-2222-3333-4444-555555555555";
const CLIENT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

function parsed() {
  const r = parseGraphCertificate(PEM);
  if (!r.ok) throw new Error(r.reason);
  return r;
}

describe("parseGraphCertificate", () => {
  it("reads key and certificate and computes both thumbprints", () => {
    const r = parsed();
    const der = new X509Certificate(TEST_CERT).raw;
    expect(r.thumbprintSha256).toBe(createHash("sha256").update(der).digest("base64url"));
    expect(r.thumbprintSha1).toBe(createHash("sha1").update(der).digest("hex").toUpperCase());
    expect(r.thumbprintSha1).toMatch(/^[0-9A-F]{40}$/);
    expect(r.notAfter.getUTCFullYear()).toBeGreaterThan(2100);
  });

  it("accepts the certificate first, CRLF and literal \\n escapes", () => {
    expect(parseGraphCertificate(TEST_CERT + TEST_KEY).ok).toBe(true);
    expect(parseGraphCertificate(PEM.replace(/\n/g, "\r\n")).ok).toBe(true);
    expect(parseGraphCertificate(PEM.trim().replace(/\n/g, "\\n")).ok).toBe(true);
  });

  it("accepts further certificates after the key's own", () => {
    expect(parseGraphCertificate(TEST_KEY + TEST_CERT + TEST_CERT).ok).toBe(true);
  });

  it("rejects a key that does not match the certificate", () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const other = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    const r = parseGraphCertificate(other + TEST_CERT);
    expect(r).toEqual({ ok: false, reason: "Der private Schlüssel passt nicht zum Zertifikat." });
  });

  it("rejects an encrypted key", () => {
    const encrypted = createKey().export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "x" }) as string;
    const r = parseGraphCertificate(encrypted + TEST_CERT);
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining("verschlüsselt") });
  });

  it("rejects a missing key, a missing certificate and garbage", () => {
    expect(parseGraphCertificate(TEST_CERT)).toMatchObject({ ok: false, reason: expect.stringContaining("privater Schlüssel") });
    expect(parseGraphCertificate(TEST_KEY)).toMatchObject({ ok: false, reason: expect.stringContaining("Zertifikat") });
    expect(parseGraphCertificate("nope")).toMatchObject({ ok: false });
    expect(
      parseGraphCertificate("-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n" + TEST_CERT),
    ).toMatchObject({ ok: false, reason: "Der private Schlüssel ist ungültig." });
  });

  it("rejects a key that is not RSA", () => {
    const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    expect(parseGraphCertificate(ec + TEST_CERT)).toEqual({ ok: false, reason: "Es werden nur RSA-Schlüssel unterstützt." });
  });

  it("rejects an expired certificate, but can still describe it", () => {
    const later = new Date("2200-01-01T00:00:00Z");
    expect(parseGraphCertificate(PEM, later)).toEqual({ ok: false, reason: "Das Zertifikat ist abgelaufen." });
    expect(inspectGraphCertificate(PEM)).toMatchObject({ ok: true });
    const early = new Date("2000-01-01T00:00:00Z");
    expect(parseGraphCertificate(PEM, early)).toMatchObject({ ok: false, reason: expect.stringContaining("noch nicht gültig") });
  });
});

function createKey() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return privateKey;
}

describe("certificateExpiry", () => {
  const now = new Date("2026-08-01T00:00:00Z");
  const day = 86_400_000;
  it("warns 30 days before the end", () => {
    expect(certificateExpiry(new Date(now.getTime() + 31 * day), now)).toBe("ok");
    expect(certificateExpiry(new Date(now.getTime() + 29 * day), now)).toBe("soon");
    expect(certificateExpiry(new Date(now.getTime() - 1), now)).toBe("expired");
  });
});

describe("clientAssertion", () => {
  const now = new Date("2026-08-01T12:00:00Z");
  const jwt = clientAssertion(TENANT, CLIENT, parsed(), now);
  const [h, p, sig] = jwt.split(".") as [string, string, string];
  const json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

  it("has a PS256 header with the certificate's x5t#S256", () => {
    expect(json(h)).toEqual({ alg: "PS256", typ: "JWT", "x5t#S256": parsed().thumbprintSha256 });
  });

  it("has the claims the token endpoint expects", () => {
    const iat = Math.floor(now.getTime() / 1000);
    expect(json(p)).toEqual({
      aud: `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`,
      iss: CLIENT,
      sub: CLIENT,
      jti: expect.stringMatching(/^[0-9a-f-]{36}$/),
      nbf: iat,
      iat,
      exp: iat + 600,
    });
    expect(json(clientAssertion(TENANT, CLIENT, parsed(), now).split(".")[1]!).jti).not.toBe(json(p).jti);
  });

  it("the signature verifies with the certificate's public key (RSASSA-PSS, SHA-256, salt 32)", () => {
    const publicKey = createPublicKey(new X509Certificate(TEST_CERT).publicKey.export({ type: "spki", format: "pem" }));
    const ok = verify(
      "sha256",
      Buffer.from(`${h}.${p}`),
      { key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 },
      Buffer.from(sig, "base64url"),
    );
    expect(ok).toBe(true);
    const tampered = verify(
      "sha256",
      Buffer.from(`${h}.${p}x`),
      { key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 },
      Buffer.from(sig, "base64url"),
    );
    expect(tampered).toBe(false);
  });

  it("is base64url without padding", () => {
    expect(jwt).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });
});

describe("tokenUrl", () => {
  it("is a fixed host with the encoded tenant", () => {
    expect(tokenUrl(TENANT)).toBe(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`);
    expect(tokenUrl("a/b")).toBe("https://login.microsoftonline.com/a%2Fb/oauth2/v2.0/token");
  });
});
