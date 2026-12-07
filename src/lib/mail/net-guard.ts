// Network safety for an SMTP host an admin typed (app mode only; an operator's
// SMTP_URL is trusted and not checked). The host is resolved FIRST, every
// address is classified, and the connection then goes to the checked IP, so a
// DNS answer that changes between check and connect cannot swap the target.
//
//   always blocked:  0.0.0.0/8, 169.254.0.0/16, fe80::/10 (link-local and the
//                    cloud metadata address), multicast, reserved, ::, fd00:ec2::254
//   loopback:        blocked unless SMTP_ALLOW_LOCAL=true
//   private ranges:  allowed (an internal relay is a common setup)
//   no encryption:   only for a private or loopback address

import { lookup } from "node:dns/promises";
import { isIPv4, isIPv6 } from "node:net";
import type { SmtpSecurity } from "@/lib/mail/config";

export type IpClass = "public" | "private" | "loopback" | "blocked";

function parseV4(ip: string): number[] | null {
  if (!isIPv4(ip)) return null;
  return ip.split(".").map(Number);
}

/** The 16 bytes of an IPv6 address, or null. Handles "::" and a dotted tail. */
function parseV6(input: string): number[] | null {
  let ip = input.split("%")[0]!;
  if (!isIPv6(ip)) return null;
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (dotted) {
    const v4 = parseV4(dotted[2]!);
    if (!v4) return null;
    const hex = (hi: number, lo: number) => ((hi << 8) | lo).toString(16);
    ip = `${dotted[1]}${hex(v4[0]!, v4[1]!)}:${hex(v4[2]!, v4[3]!)}`;
  }
  const [left, right] = ip.split("::") as [string, string | undefined];
  const groups = (s: string) => (s === "" ? [] : s.split(":"));
  const l = groups(left);
  const r = right === undefined ? [] : groups(right);
  const fill = right === undefined ? 0 : 8 - l.length - r.length;
  if (fill < 0 || (right === undefined && l.length !== 8)) return null;
  const bytes: number[] = [];
  for (const g of [...l, ...Array<string>(fill).fill("0"), ...r]) {
    const n = parseInt(g, 16);
    if (Number.isNaN(n)) return null;
    bytes.push(n >> 8, n & 255);
  }
  return bytes;
}

function classifyV4([a, b]: number[]): IpClass {
  if (a === 0) return "blocked";
  if (a === 127) return "loopback";
  if (a === 169 && b === 254) return "blocked";
  if (a! >= 224) return "blocked"; // multicast, reserved, broadcast
  if (a === 10) return "private";
  if (a === 172 && b! >= 16 && b! <= 31) return "private";
  if (a === 192 && b === 168) return "private";
  if (a === 100 && b! >= 64 && b! <= 127) return "private"; // carrier-grade NAT, e.g. VPN overlays
  return "public";
}

/** Range of one address. Anything that is not an IP literal is blocked. */
export function classifyIp(ip: string): IpClass {
  const v4 = parseV4(ip);
  if (v4) return classifyV4(v4);
  const b = parseV6(ip);
  if (!b) return "blocked";
  const zeros = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  if (zeros(0, 15)) return b[15] === 0 ? "blocked" : b[15] === 1 ? "loopback" : "public";
  // ::ffff:a.b.c.d (v4-mapped) and 64:ff9b::a.b.c.d (NAT64): judge the v4 part.
  if (zeros(0, 10) && b[10] === 0xff && b[11] === 0xff) return classifyV4(b.slice(12));
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zeros(4, 12)) return classifyV4(b.slice(12));
  if (b[0] === 0xff) return "blocked"; // multicast
  if (b[0] === 0xfe && (b[1]! & 0xc0) === 0x80) return "blocked"; // fe80::/10
  if (b[0] === 0xfd && b[1] === 0x00 && b[2] === 0x0e && b[3] === 0xc2 && zeros(4, 14) && b[14] === 0x02 && b[15] === 0x54) {
    return "blocked"; // fd00:ec2::254, the AWS metadata address
  }
  if ((b[0]! & 0xfe) === 0xfc) return "private"; // fc00::/7
  return "public";
}

export type TargetProblem = "blocked" | "insecure" | "dns";

export type TargetCheck =
  | { ok: true; ip: string }
  | { ok: false; problem: TargetProblem; message: string };

export const TARGET_MESSAGE: Record<TargetProblem, string> = {
  blocked: "Diese Serveradresse ist nicht erlaubt (Link-Local, Loopback, Metadaten- oder reservierte Adresse).",
  insecure: "Ohne Verschlüsselung ist nur ein Server im internen Netz erlaubt. Bitte STARTTLS oder TLS wählen.",
  dns: "Der Servername konnte nicht aufgelöst werden.",
};

const fail = (problem: TargetProblem): TargetCheck => ({ ok: false, problem, message: TARGET_MESSAGE[problem] });

/** Pure decision over the addresses a name resolved to. */
export function judgeAddresses(addresses: string[], security: SmtpSecurity, allowLocal: boolean): TargetCheck {
  if (addresses.length === 0) return fail("dns");
  const classes = addresses.map(classifyIp);
  // One bad address among several is enough to refuse: which one the client
  // would pick is not ours to guess.
  if (classes.some((c) => c === "blocked" || (c === "loopback" && !allowLocal))) return fail("blocked");
  if (security === "none" && classes.includes("public")) return fail("insecure");
  return { ok: true, ip: addresses[0]! };
}

/** Resolve `host` and check it. The caller connects to `ip`, not to the name. */
export async function checkSmtpTarget(
  host: string,
  security: SmtpSecurity,
  allowLocal = process.env.SMTP_ALLOW_LOCAL === "true",
): Promise<TargetCheck> {
  let addresses: string[];
  try {
    addresses = (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  } catch {
    return fail("dns");
  }
  return judgeAddresses(addresses, security, allowLocal);
}
