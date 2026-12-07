import { describe, expect, it } from "vitest";
import { classifyIp, judgeAddresses } from "./net-guard";

describe("classifyIp", () => {
  it("classifies IPv4", () => {
    const cases: [string, string][] = [
      ["8.8.8.8", "public"],
      ["93.184.216.34", "public"],
      ["10.1.2.3", "private"],
      ["172.16.0.1", "private"],
      ["172.31.255.255", "private"],
      ["172.32.0.1", "public"],
      ["172.15.0.1", "public"],
      ["192.168.1.10", "private"],
      ["100.64.0.1", "private"],
      ["127.0.0.1", "loopback"],
      ["127.9.9.9", "loopback"],
      ["0.0.0.0", "blocked"],
      ["0.1.2.3", "blocked"],
      ["169.254.169.254", "blocked"],
      ["169.254.0.1", "blocked"],
      ["224.0.0.1", "blocked"],
      ["239.255.255.255", "blocked"],
      ["255.255.255.255", "blocked"],
    ];
    for (const [ip, expected] of cases) expect(classifyIp(ip), ip).toBe(expected);
  });

  it("classifies IPv6", () => {
    const cases: [string, string][] = [
      ["2001:4860:4860::8888", "public"],
      ["::1", "loopback"],
      ["0:0:0:0:0:0:0:1", "loopback"],
      ["::", "blocked"],
      ["fe80::1", "blocked"],
      ["febf::1", "blocked"],
      ["fe80::1%eth0", "blocked"],
      ["ff02::1", "blocked"],
      ["fc00::1", "private"],
      ["fd12:3456::1", "private"],
      ["fd00:ec2::254", "blocked"],
      ["fd00:ec2::253", "private"],
    ];
    for (const [ip, expected] of cases) expect(classifyIp(ip), ip).toBe(expected);
  });

  it("judges the IPv4 part of mapped and NAT64 addresses", () => {
    const cases: [string, string][] = [
      ["::ffff:8.8.8.8", "public"],
      ["::ffff:10.0.0.1", "private"],
      ["::ffff:127.0.0.1", "loopback"],
      ["::ffff:7f00:1", "loopback"],
      ["::ffff:169.254.169.254", "blocked"],
      ["::ffff:a9fe:a9fe", "blocked"],
      ["::ffff:0.0.0.0", "blocked"],
      ["64:ff9b::a9fe:a9fe", "blocked"],
      ["64:ff9b::808:808", "public"],
    ];
    for (const [ip, expected] of cases) expect(classifyIp(ip), ip).toBe(expected);
  });

  it("blocks anything that is not an address", () => {
    for (const ip of ["", "mail.example.com", "1.2.3", "999.1.1.1", "1.2.3.4.5"]) expect(classifyIp(ip), ip).toBe("blocked");
  });
});

describe("judgeAddresses", () => {
  it("allows public and private addresses and returns the first", () => {
    expect(judgeAddresses(["93.184.216.34"], "starttls", false)).toEqual({ ok: true, ip: "93.184.216.34" });
    expect(judgeAddresses(["10.0.0.5"], "tls", false)).toEqual({ ok: true, ip: "10.0.0.5" });
  });

  it("allows loopback only with the flag", () => {
    expect(judgeAddresses(["127.0.0.1"], "none", false)).toMatchObject({ ok: false, problem: "blocked" });
    expect(judgeAddresses(["::1"], "starttls", false)).toMatchObject({ ok: false, problem: "blocked" });
    expect(judgeAddresses(["127.0.0.1"], "none", true)).toEqual({ ok: true, ip: "127.0.0.1" });
  });

  it("never allows link-local or metadata, flag or not", () => {
    expect(judgeAddresses(["169.254.169.254"], "tls", true)).toMatchObject({ problem: "blocked" });
    expect(judgeAddresses(["fe80::1"], "tls", true)).toMatchObject({ problem: "blocked" });
  });

  it("refuses when any one of several addresses is bad", () => {
    expect(judgeAddresses(["93.184.216.34", "169.254.169.254"], "tls", true)).toMatchObject({ problem: "blocked" });
  });

  it("allows no encryption only inside the internal network", () => {
    expect(judgeAddresses(["93.184.216.34"], "none", false)).toMatchObject({ ok: false, problem: "insecure" });
    expect(judgeAddresses(["10.0.0.5"], "none", false)).toMatchObject({ ok: true });
    expect(judgeAddresses(["10.0.0.5", "93.184.216.34"], "none", false)).toMatchObject({ problem: "insecure" });
  });

  it("reports an empty answer as a DNS problem", () => {
    expect(judgeAddresses([], "tls", false)).toMatchObject({ ok: false, problem: "dns" });
  });
});
