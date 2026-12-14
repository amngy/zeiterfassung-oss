import { describe, expect, it } from "vitest";
import { chooseMailbox, entraObjectId, parseMailboxOverride } from "./mailbox";

const TID = "11111111-2222-3333-4444-555555555555";
const OID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const entra = { provider: "microsoft-entra-id", subject: `${TID}:${OID}` };

describe("entraObjectId", () => {
  it("takes the object id of a link in the configured tenant", () => {
    expect(entraObjectId([entra], TID)).toBe(OID);
    expect(entraObjectId([entra], TID.toUpperCase())).toBe(OID);
  });
  it("ignores another tenant, another provider and malformed subjects", () => {
    expect(entraObjectId([entra], "99999999-2222-3333-4444-555555555555")).toBeNull();
    expect(entraObjectId([{ provider: "google", subject: `${TID}:${OID}` }], TID)).toBeNull();
    expect(entraObjectId([{ provider: "microsoft-entra-id", subject: "nonsense" }], TID)).toBeNull();
    expect(entraObjectId([{ provider: "microsoft-entra-id", subject: `${TID}:not-a-guid` }], TID)).toBeNull();
    expect(entraObjectId([{ provider: "microsoft-entra-id", subject: `${TID}:${OID}:x` }], TID)).toBeNull();
  });
  it("needs a tenant", () => {
    expect(entraObjectId([entra], undefined)).toBeNull();
  });
});

describe("chooseMailbox", () => {
  const base = { email: "anna@firma.de", accounts: [entra], tenantId: TID };
  it("an admin override wins", () => {
    expect(chooseMailbox({ ...base, kind: "graph", override: "shared@firma.de" })).toBe("shared@firma.de");
    expect(chooseMailbox({ ...base, kind: "google", override: "shared@firma.de" })).toBe("shared@firma.de");
  });
  it("Graph uses the Entra object id of the configured tenant", () => {
    expect(chooseMailbox({ ...base, kind: "graph", override: null })).toBe(OID);
  });
  it("otherwise the e-mail address", () => {
    expect(chooseMailbox({ ...base, kind: "graph", override: null, accounts: [] })).toBe("anna@firma.de");
    expect(chooseMailbox({ ...base, kind: "graph", override: null, tenantId: "other.onmicrosoft.com" })).toBe("anna@firma.de");
  });
  it("Google and the fake always use the address", () => {
    expect(chooseMailbox({ ...base, kind: "google", override: null })).toBe("anna@firma.de");
    expect(chooseMailbox({ ...base, kind: "fake", override: "  " })).toBe("anna@firma.de");
  });
});

describe("parseMailboxOverride", () => {
  it("accepts an address or an object id", () => {
    expect(parseMailboxOverride(" team@firma.de ")).toBe("team@firma.de");
    expect(parseMailboxOverride(OID.toUpperCase())).toBe(OID);
  });
  it("rejects anything else", () => {
    expect(parseMailboxOverride("")).toBeNull();
    expect(parseMailboxOverride("a b@firma.de")).toBeNull();
    expect(parseMailboxOverride("../etc")).toBeNull();
    expect(parseMailboxOverride("a/b@firma.de")).toBeNull();
    expect(parseMailboxOverride("x")).toBeNull();
  });
});
