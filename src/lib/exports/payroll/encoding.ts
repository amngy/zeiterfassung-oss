// Text → bytes for the payroll files. The programs differ in what they read
// (DATEV: Windows-1252), so the encoding is chosen per target or setting. A
// character the encoding cannot represent is refused, never replaced by `?`:
// a name that silently changes in a payroll file is worse than no file.

import { PayrollRenderError } from "./target";
import type { PayrollEncoding } from "./settings";

/** Windows-1252 code points of 0x80–0x9F that differ from Latin-1. */
const CP1252_SPECIALS: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86,
  0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c,
  0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95,
  0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};

function refuse(ch: string, index: number): never {
  const code = ch.codePointAt(0) ?? 0;
  throw new PayrollRenderError(
    `Das Zeichen „${ch}“ (U+${code.toString(16).toUpperCase().padStart(4, "0")}, Position ${index}) kann in dieser Zeichenkodierung nicht dargestellt werden.`,
  );
}

function windows1252(text: string): Uint8Array {
  const out: number[] = [];
  let index = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80 || (cp >= 0xa0 && cp <= 0xff)) out.push(cp);
    else if (CP1252_SPECIALS[cp] !== undefined) out.push(CP1252_SPECIALS[cp]!);
    else refuse(ch, index);
    index += ch.length;
  }
  return Uint8Array.from(out);
}

function utf8(text: string): Uint8Array {
  let index = 0;
  for (const ch of text) {
    // A lone surrogate would be turned into U+FFFD by TextEncoder.
    const cp = ch.codePointAt(0)!;
    if (cp >= 0xd800 && cp <= 0xdfff) refuse(ch, index);
    index += ch.length;
  }
  return new TextEncoder().encode(text);
}

/** Encode `text`; throws PayrollRenderError for a character the encoding cannot hold. */
export function encodeText(text: string, encoding: PayrollEncoding): Uint8Array {
  if (encoding === "windows-1252") return windows1252(text);
  const bytes = utf8(text);
  if (encoding === "utf-8") return bytes;
  const out = new Uint8Array(bytes.length + 3);
  out.set([0xef, 0xbb, 0xbf], 0);
  out.set(bytes, 3);
  return out;
}

/** Lines joined with CR LF and terminated by one. A line must not carry a line break itself. */
export function joinLines(lines: string[]): string {
  for (const line of lines) {
    if (/[\r\n]/.test(line)) throw new PayrollRenderError("Ein Wert enthält einen Zeilenumbruch und wird nicht exportiert.");
  }
  return lines.map((l) => `${l}\r\n`).join("");
}
