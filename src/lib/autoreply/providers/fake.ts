import { randomUUID } from "node:crypto";
import { AutoReplyError, type AutoReplyProvider, type CurrentReply, type ScheduledReply } from "@/lib/autoreply/types";

// An in-memory "mail system" for the end-to-end tests and local trials
// (AUTOREPLY_PROVIDER=fake together with AUTOREPLY_FAKE=1). It records the
// current reply and the forwarding rules per mailbox. Nothing ever reaches a
// real mailbox. NEVER use it in production.
//
// The store hangs on globalThis so a hot reload keeps it, and so a test can
// look at it. `failNext` makes the next call of a kind fail, to try the
// error and retry paths.

export interface FakeRule {
  id: string;
  to: string[];
}

export interface FakeMailbox {
  reply: CurrentReply;
  rules: Map<string, FakeRule>;
}

interface FakeWorld {
  mailboxes: Map<string, FakeMailbox>;
  /** Stage names whose next call fails once, with this code. */
  failNext: Map<string, string>;
}

const g = globalThis as unknown as { __autoReplyFake?: FakeWorld };

function world(): FakeWorld {
  g.__autoReplyFake ??= { mailboxes: new Map(), failNext: new Map() };
  return g.__autoReplyFake;
}

function box(mailbox: string): FakeMailbox {
  const w = world();
  let m = w.mailboxes.get(mailbox);
  if (!m) {
    m = { reply: { status: "disabled" }, rules: new Map() };
    w.mailboxes.set(mailbox, m);
  }
  return m;
}

function maybeFail(stage: "read" | "apply" | "clear" | "forward" | "unforward"): void {
  const w = world();
  const code = w.failNext.get(stage);
  if (code) {
    w.failNext.delete(stage);
    throw new AutoReplyError(stage, 500, code);
  }
}

/** What the fake mailbox holds, for tests. */
export function fakeMailbox(mailbox: string): { reply: CurrentReply; rules: FakeRule[] } {
  const m = box(mailbox);
  return { reply: { ...m.reply }, rules: [...m.rules.values()] };
}

/** Put a reply into a fake mailbox as if the employee had typed it. */
export function fakeSetReply(mailbox: string, reply: CurrentReply): void {
  box(mailbox).reply = reply;
}

/** Make the next call of this stage fail once. */
export function fakeFailNext(stage: "read" | "apply" | "clear" | "forward" | "unforward", code = "fake_failure"): void {
  world().failNext.set(stage, code);
}

/** Empty everything. */
export function fakeReset(): void {
  world().mailboxes.clear();
  world().failNext.clear();
}

export function createFakeProvider(): AutoReplyProvider {
  return {
    kind: "fake",
    supportsForwarding: true,
    async read(mailbox) {
      maybeFail("read");
      return { ...box(mailbox).reply };
    },
    async apply(mailbox, reply: ScheduledReply) {
      maybeFail("apply");
      box(mailbox).reply = {
        status: "scheduled",
        startUtc: reply.startUtc,
        endUtc: reply.endUtc,
        internalHtml: reply.internalHtml,
        externalHtml: reply.externalHtml,
        plainText: reply.plainText,
        externalAudience: reply.externalAudience,
      };
    },
    async clear(mailbox) {
      maybeFail("clear");
      box(mailbox).reply = { status: "disabled" };
    },
    async addForward(mailbox, to) {
      maybeFail("forward");
      const id = `fake-rule-${randomUUID()}`;
      box(mailbox).rules.set(id, { id, to: [...to] });
      return { ruleId: id };
    },
    async removeForward(mailbox, ruleId) {
      maybeFail("unforward");
      box(mailbox).rules.delete(ruleId);
    },
    async test(mailbox) {
      maybeFail("read");
      box(mailbox);
    },
  };
}
