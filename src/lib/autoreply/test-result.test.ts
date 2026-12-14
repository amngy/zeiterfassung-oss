import { describe, expect, it } from "vitest";
import { classifyConnectionError } from "./test-result";
import { AutoReplyError } from "./types";

const e = (stage: ConstructorParameters<typeof AutoReplyError>[0], status: number | null, code: string) => new AutoReplyError(stage, status, code);

describe("classifyConnectionError", () => {
  it("sorts by stage, status and code", () => {
    expect(classifyConnectionError(e("read", null, "ECONNREFUSED"))).toBe("unreachable");
    expect(classifyConnectionError(e("read", null, "ETIMEDOUT"))).toBe("timeout");
    expect(classifyConnectionError(e("read", null, "CERT_HAS_EXPIRED"))).toBe("tls");
    expect(classifyConnectionError(e("token", null, "invalid_certificate"))).toBe("auth");
    expect(classifyConnectionError(e("token", 401, "AADSTS7000215"))).toBe("auth");
    expect(classifyConnectionError(e("token", 400, "unauthorized_client"))).toBe("permission");
    expect(classifyConnectionError(e("read", 403, "ErrorAccessDenied"))).toBe("permission");
    expect(classifyConnectionError(e("read", 404, "ErrorInvalidUser"))).toBe("mailbox");
    expect(classifyConnectionError(e("read", 500, "x"))).toBe("failed");
  });
  it("anything else is a plain failure", () => {
    expect(classifyConnectionError(new Error("boom"))).toBe("failed");
  });
});
