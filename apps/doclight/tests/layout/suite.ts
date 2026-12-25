/** One browser per test file. Script errors in the page fail the test that caused them. */
import { afterAll, afterEach, beforeAll, expect } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { startSession, type Session } from "./browser";

export interface Suite {
  page(): Page;
  session(): Session;
  keys(...names: string[]): Promise<void>;
  /** Where the text is against where the layout says it is, pixels. */
  drift(): Promise<number>;
  /** Text in the first line of each page. */
  starts(): Promise<string[]>;
  frame(): Promise<void>;
}

export function browserSuite(options: BrowserContextOptions = {}): Suite {
  let session: Session;
  beforeAll(async () => {
    session = await startSession(options);
  }, 90_000);
  afterAll(() => session?.close(), 60_000);
  afterEach(() => expect(session.errors.splice(0)).toEqual([]));
  const page = () => session.page;
  return {
    page,
    session: () => session,
    async keys(...names) {
      for (const name of names) {
        await page().keyboard.press(name);
        // The browser tells the editor about a moved caret a moment later.
        await page().evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve))));
      }
    },
    drift: () => page().evaluate(() => {
      harness.layout.flush();
      return harness.layout.audit().worst;
    }),
    starts: () => page().evaluate(() => {
      harness.layout.flush();
      return harness.starts();
    }),
    frame: () => page().evaluate(() => new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())))),
  };
}
