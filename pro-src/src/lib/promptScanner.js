/**
 * Single owner for reminder / unsent prompt scans.
 *
 * Coalesces rebuild requests, yields before heavy work, pauses while any sheet
 * is open, and publishes { queue, count } to subscribers. UI components must
 * not call buildPromptQueue on the render path (Levi 2026-09-02 freeze fix).
 */
import {
  activeReminderCount,
  buildPromptQueue,
  isRemindersPaused,
} from "./followUpReminders.js";
import { anySheetOpen, subscribeSheets } from "./sheetRegistry.js";
import { yieldToInput } from "./yield.js";

let latest = {
  queue: [],
  count: 0,
  at: 0,
  gen: 0,
  reason: "",
};
let running = false;
let pending = null;
let sheetWaitUnsub = null;
const listeners = new Set();

function publish(next) {
  latest = next;
  for (const fn of [...listeners]) {
    try {
      fn(latest);
    } catch {
      /* one bad subscriber must not stall others */
    }
  }
}

function waitUntilSheetsClear() {
  return new Promise((resolve) => {
    if (!anySheetOpen()) {
      resolve();
      return;
    }
    if (sheetWaitUnsub) {
      sheetWaitUnsub();
      sheetWaitUnsub = null;
    }
    sheetWaitUnsub = subscribeSheets((n) => {
      if (n > 0) return;
      if (sheetWaitUnsub) {
        sheetWaitUnsub();
        sheetWaitUnsub = null;
      }
      resolve();
    });
  });
}

async function runLoop() {
  if (running) return;
  running = true;
  try {
    while (pending) {
      const input = pending;
      pending = null;

      if (anySheetOpen()) {
        await waitUntilSheetsClear();
        // Keep the newest input; if nothing newer arrived, retry this one.
        if (!pending) pending = input;
        continue;
      }

      await yieldToInput();
      if (anySheetOpen()) {
        if (!pending) pending = input;
        continue;
      }

      const now = input.now instanceof Date ? input.now : new Date();
      const today = input.today;
      const events = input.events || [];
      const jobs = input.jobs || [];
      const commands = input.commands || [];

      let queue = [];
      let count = 0;
      if (!isRemindersPaused(now)) {
        queue = buildPromptQueue(events, jobs, today, now, commands);
        // Second pass is indexed now (cal/snooze/commands) — badge stays accurate.
        count = activeReminderCount(events, jobs, today, now, commands);
      }

      // Another request won while we scanned — drop this result and loop.
      if (pending) continue;

      publish({
        queue,
        count,
        at: Date.now(),
        gen: latest.gen + 1,
        reason: input.reason || "",
      });

      await yieldToInput();
    }
  } finally {
    running = false;
    if (pending) {
      // Kick without awaiting — caller already returned.
      void runLoop();
    }
  }
}

/**
 * Ask for a scan. Coalesces: at most one in flight + one pending.
 * @param {{ events?: any[], jobs?: any[], commands?: any[], today: string, now?: Date, reason?: string }} input
 */
let bootHoldUntil = 0;

/** Hold scans until boot quiet window ends (Levi 2026-09-02 V485). */
export function holdPromptScansForMs(ms = 12_000) {
  bootHoldUntil = Date.now() + Math.max(0, ms | 0);
}

export function requestScan(input) {
  if (!input || !input.today) return;
  // Drop early boot scans — they owned the main thread while popups painted.
  if (Date.now() < bootHoldUntil && input.reason !== "verify-done") {
    pending = {
      events: input.events || [],
      jobs: input.jobs || [],
      commands: input.commands || [],
      today: input.today,
      now: input.now,
      reason: input.reason || "boot-deferred",
    };
    // Schedule one kick after the hold — do not run now.
    const wait = bootHoldUntil - Date.now() + 50;
    setTimeout(() => {
      if (Date.now() >= bootHoldUntil) void runLoop();
    }, Math.max(50, wait));
    return;
  }
  pending = {
    events: input.events || [],
    jobs: input.jobs || [],
    commands: input.commands || [],
    today: input.today,
    now: input.now,
    reason: input.reason || "",
  };
  void runLoop();
}

/** Subscribe to scan results. Fires immediately with the latest snapshot. */
export function subscribePromptScan(fn) {
  if (typeof fn !== "function") return () => {};
  listeners.add(fn);
  try {
    fn(latest);
  } catch {
    /* ignore */
  }
  return () => listeners.delete(fn);
}

export function getPromptScan() {
  return latest;
}

/** Test-only reset. */
export function __resetPromptScanner() {
  latest = { queue: [], count: 0, at: 0, gen: 0, reason: "" };
  running = false;
  pending = null;
  if (sheetWaitUnsub) {
    sheetWaitUnsub();
    sheetWaitUnsub = null;
  }
  listeners.clear();
}
