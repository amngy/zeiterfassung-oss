import {
  constants,
  createHash,
  createPrivateKey,
  randomUUID,
  sign,
  X509Certificate,
  type KeyObject,
} from "node:crypto";
import { normalizePem } from "@/lib/mail/config";

// The certificate login of Microsoft Graph: one PEM with an unencrypted RSA key
// and its certificate, and the signed client assertion (RFC 7523) that proves
// possession of the key. Pure apart from node:crypto, so it is unit tested.

export interface GraphCertificate {
  key: KeyObject;
  /** base64url SHA-256 of the DER certificate: the "x5t#S256" header. */
  thumbprintSha256: string;
  /** SHA-1 as the Entra portal shows it: uppercase hex, no colons. For display only. */
  thumbprintSha1: string;
  notBefore: Date;
  notAfter: Date;
}

export type GraphCertificateResult = ({ ok: true } & GraphCertificate) | { ok: false; reason: string };

const KEY_BLOCK = /-----BEGIN ((?:RSA )?PRIVATE KEY)-----[\s\S]+?-----END \1-----/;
const CERT_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

const fail = (reason: string) => ({ ok: false, reason }) as const;

/**
 * Reads the key and certificate from one PEM (real newlines or literal "\n")
 * without looking at the validity period, so an expired certificate can still
 * be described on the settings page. Use parseGraphCertificate to sign.
 */
export function inspectGraphCertificate(input: string): GraphCertificateResult {
  const pem = normalizePem(input);
  if (/ENCRYPTED PRIVATE KEY|Proc-Type:\s*4,ENCRYPTED/.test(pem)) {
    return fail("Der private Schlüssel ist verschlüsselt. Bitte einen Schlüssel ohne Passwort verwenden.");
  }
  const keyPem = KEY_BLOCK.exec(pem)?.[0];
  if (!keyPem) return fail("Kein privater Schlüssel gefunden (BEGIN PRIVATE KEY).");
  const certPems = pem.match(CERT_BLOCK);
  if (!certPems) return fail("Kein Zertifikat gefunden (BEGIN CERTIFICATE).");

  let key: KeyObject;
  try {
    key = createPrivateKey(keyPem);
  } catch {
    return fail("Der private Schlüssel ist ungültig.");
  }
  if (key.asymmetricKeyType !== "rsa") return fail("Es werden nur RSA-Schlüssel unterstützt.");
  if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return fail("Der RSA-Schlüssel muss mindestens 2048 Bit haben.");

  let certs: X509Certificate[];
  try {
    certs = certPems.map((c) => new X509Certificate(c));
  } catch {
    return fail("Das Zertifikat ist ungültig.");
  }
  // A chain may follow the leaf; the one that belongs to the key is the one to use.
  const cert = certs.find((c) => c.checkPrivateKey(key));
  if (!cert) return fail("Der private Schlüssel passt nicht zum Zertifikat.");

  return {
    ok: true,
    key,
    thumbprintSha256: createHash("sha256").update(cert.raw).digest("base64url"),
    thumbprintSha1: createHash("sha1").update(cert.raw).digest("hex").toUpperCase(),
    notBefore: new Date(cert.validFrom),
    notAfter: new Date(cert.validTo),
  };
}

/** Like inspectGraphCertificate, but an expired or not yet valid certificate is refused. */
export function parseGraphCertificate(input: string, now = new Date()): GraphCertificateResult {
  const cert = inspectGraphCertificate(input);
  if (!cert.ok) return cert;
  if (cert.notAfter.getTime() < now.getTime()) return fail("Das Zertifikat ist abgelaufen.");
  if (cert.notBefore.getTime() > now.getTime()) return fail("Das Zertifikat ist noch nicht gültig.");
  return cert;
}

export const EXPIRY_WARNING_DAYS = 30;

/** "soon" within 30 days before the end, "expired" after it. */
export function certificateExpiry(notAfter: Date, now = new Date()): "ok" | "soon" | "expired" {
  const left = notAfter.getTime() - now.getTime();
  if (left < 0) return "expired";
  return left < EXPIRY_WARNING_DAYS * 86_400_000 ? "soon" : "ok";
}

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/** Seconds a client assertion is valid. */
const ASSERTION_TTL = 600;

/** The token endpoint of a tenant. Also the audience of the assertion. */
export function tokenUrl(tenantId: string): string {
  return `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
}

/** A signed JWT (PS256) for the client_assertion parameter. */
export function clientAssertion(tenantId: string, clientId: string, cert: GraphCertificate, now = new Date()): string {
  const iat = Math.floor(now.getTime() / 1000);
  const header = { alg: "PS256", typ: "JWT", "x5t#S256": cert.thumbprintSha256 };
  const claims = { aud: tokenUrl(tenantId), iss: clientId, sub: clientId, jti: randomUUID(), nbf: iat, iat, exp: iat + ASSERTION_TTL };
  const data = `${b64(JSON.stringify(header))}.${b64(JSON.stringify(claims))}`;
  const signature = sign("sha256", Buffer.from(data), {
    key: cert.key,
    padding: constants.RSA_PKCS1_PSS_PADDING,
    saltLength: 32, // PS256: salt as long as the SHA-256 digest
  });
  return `${data}.${b64(signature)}`;
}
