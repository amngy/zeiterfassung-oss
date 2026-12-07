import { after } from "next/server";

/**
 * Run `task` once the response has gone out, so a slow mail server never holds
 * up an action and nothing is emitted for a change that rolled back (the task
 * looks the committed rows up). Outside a request (seed, tests, scripts) there
 * is no response to wait for and nobody to notify, so the task is dropped.
 * A failing task is logged by code only and never reaches the caller.
 */
export function afterResponse(task: () => Promise<unknown>): void {
  try {
    after(async () => {
      try {
        await task();
      } catch (e) {
        console.error("notify: task failed", (e as { code?: string }).code ?? "");
      }
    });
  } catch {
    // not in a request scope
  }
}
