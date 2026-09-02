import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  requestScan,
  subscribePromptScan,
  getPromptScan,
  __resetPromptScanner,
} from "../src/lib/promptScanner.js";
import { registerSheet, __resetSheetRegistry } from "../src/lib/sheetRegistry.js";

describe("promptScanner", () => {
  beforeEach(() => {
    __resetPromptScanner();
    __resetSheetRegistry();
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
  });
  afterEach(() => {
    __resetPromptScanner();
    __resetSheetRegistry();
  });

  it("coalesces and publishes a snapshot", async () => {
    const snaps = [];
    const unsub = subscribePromptScan((s) => snaps.push({ ...s }));
    requestScan({
      events: [],
      jobs: [
        {
          id: "j1",
          customer: "Ada",
          invoiceNo: "100",
          invoiceDate: "2026-08-20",
        },
      ],
      commands: [],
      today: "2026-09-02",
      now: new Date("2026-09-02T12:00:00"),
      reason: "test",
    });
    // Scanner yields then builds — wait a few ticks.
    await vi.waitFor(() => expect(getPromptScan().gen).toBeGreaterThan(0), { timeout: 2000 });
    expect(getPromptScan().queue.length).toBeGreaterThan(0);
    unsub();
  });

  it("pauses while a sheet is open, then resumes", async () => {
    const release = registerSheet();
    requestScan({
      events: [],
      jobs: [
        {
          id: "j2",
          customer: "Bob",
          invoiceNo: "200",
          invoiceDate: "2026-08-20",
        },
      ],
      commands: [],
      today: "2026-09-02",
      now: new Date("2026-09-02T12:00:00"),
      reason: "blocked",
    });
    await new Promise((r) => setTimeout(r, 80));
    expect(getPromptScan().gen).toBe(0);
    release();
    await vi.waitFor(() => expect(getPromptScan().gen).toBeGreaterThan(0), { timeout: 2000 });
  });
});
