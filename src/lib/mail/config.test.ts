import { describe, expect, it } from "vitest";
import { parseMailConfig } from "./config";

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
      smtpUrl: "smtp://user:pass@mail.example.com:587",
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
