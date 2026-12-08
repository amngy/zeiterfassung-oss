import { describe, expect, it } from "vitest";
import { encodeText, joinLines } from "./encoding";
import { PayrollRenderError } from "./target";

describe("encodeText", () => {
  it("encodes umlauts, ß and the euro sign as single Windows-1252 bytes", () => {
    expect([...encodeText("äöüÄÖÜß€", "windows-1252")]).toEqual([0xe4, 0xf6, 0xfc, 0xc4, 0xd6, 0xdc, 0xdf, 0x80]);
  });

  it("keeps ASCII as it is", () => {
    expect([...encodeText("Az09;,'", "windows-1252")]).toEqual([...new TextEncoder().encode("Az09;,'")]);
  });

  it("refuses what Windows-1252 cannot hold instead of writing ?", () => {
    expect(() => encodeText("Zażółć", "windows-1252")).toThrow(PayrollRenderError);
    expect(() => encodeText("日本", "windows-1252")).toThrow(/U\+65E5/);
    expect(() => encodeText("😀", "windows-1252")).toThrow(PayrollRenderError);
    // C1 controls and the five undefined code points are not Windows-1252 either.
    expect(() => encodeText("\u0081", "windows-1252")).toThrow(PayrollRenderError);
    expect(() => encodeText("\u008d", "windows-1252")).toThrow(PayrollRenderError);
  });

  it("encodes UTF-8 with and without BOM and refuses a lone surrogate", () => {
    expect([...encodeText("ä", "utf-8")]).toEqual([0xc3, 0xa4]);
    expect([...encodeText("ä", "utf-8-bom")]).toEqual([0xef, 0xbb, 0xbf, 0xc3, 0xa4]);
    expect([...encodeText("😀", "utf-8")]).toEqual([0xf0, 0x9f, 0x98, 0x80]);
    expect(() => encodeText("a\ud800b", "utf-8")).toThrow(PayrollRenderError);
  });
});

describe("joinLines", () => {
  it("ends every line, the last one too, with CR LF", () => {
    expect(joinLines(["a", "", "b"])).toBe("a\r\n\r\nb\r\n");
    expect(joinLines([])).toBe("");
  });

  it("refuses a line that carries a line break", () => {
    expect(() => joinLines(["a\nb"])).toThrow(PayrollRenderError);
    expect(() => joinLines(["a\rb"])).toThrow(PayrollRenderError);
  });
});
