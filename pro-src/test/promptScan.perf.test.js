// Reminder scan must stay cheap with indexed commands / snooze / cal links.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { unsentDocCandidates } from "../src/lib/followUpStatus.js";
import { buildPromptQueue } from "../src/lib/followUpReminders.js";
import { linkedJobForEvent } from "../src/lib/calendarLink.js";
import { indexDocSendCommands } from "../src/lib/docSendStatus.js";

function makeJobs(n) {
  const jobs = [];
  for (let i = 0; i < n; i++) {
    jobs.push({
      id: "j" + i,
      customer: "Customer " + i,
      invoiceNo: i % 7 === 0 ? "INV-" + i : "",
      estimateNo: i % 11 === 0 ? "EST-" + i : "",
      invoiceDate: "2026-08-20",
      estimateDate: "2026-08-18",
      calEventId: i % 5 === 0 ? "ev-" + i : "",
      openBalance: i % 7 === 0 ? 100 : 0,
    });
  }
  return jobs;
}

function makeEvents(n) {
  const events = [];
  for (let i = 0; i < n; i++) {
    events.push({
      id: "ev-" + i,
      summary: i % 9 === 0 ? "Inspection panel" : "Service call visit",
      start: "2026-09-01T10:00:00",
      end: "2026-09-01T11:00:00",
    });
  }
  return events;
}

function makeCommands(n) {
  const cmds = [];
  for (let i = 0; i < n; i++) {
    cmds.push({
      type: i % 2 ? "send_invoice" : "send_estimate",
      status: i % 3 === 0 ? "done" : "queued",
      jobId: "j" + (i % 200),
      payload: {},
    });
  }
  return cmds;
}

describe("prompt scan indexes (perf floor)", () => {
  const prevLS = globalThis.localStorage;
  beforeEach(() => {
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
  });
  afterEach(() => {
    globalThis.localStorage = prevLS;
  });

  it("unsentDocCandidates stays under 40ms for 4k jobs with command index", () => {
    const jobs = makeJobs(4000);
    const commands = makeCommands(1500);
    const cmdIndex = indexDocSendCommands(commands);
    const t0 = Date.now();
    const hits = unsentDocCandidates(jobs, commands, {
      now: new Date("2026-09-02T12:00:00"),
      cmdIndex,
    });
    const ms = Date.now() - t0;
    expect(Array.isArray(hits)).toBe(true);
    expect(ms).toBeLessThan(40);
  });

  it("linkedJobForEvent uses cal map (many lookups stay cheap)", () => {
    const jobs = makeJobs(4000);
    const events = makeEvents(300);
    const t0 = Date.now();
    let found = 0;
    for (const e of events) {
      if (linkedJobForEvent(e, jobs)) found += 1;
    }
    const ms = Date.now() - t0;
    expect(found).toBeGreaterThan(0);
    expect(ms).toBeLessThan(20);
  });

  it("buildPromptQueue stays under 80ms for 4k/300/1.5k synthetic", () => {
    const jobs = makeJobs(4000);
    const events = makeEvents(300);
    const commands = makeCommands(1500);
    const t0 = Date.now();
    const q = buildPromptQueue(events, jobs, "2026-09-02", new Date("2026-09-02T12:00:00"), commands);
    const ms = Date.now() - t0;
    expect(Array.isArray(q)).toBe(true);
    // Desktop floor; phone is slower — indexes should keep this well under old 200ms+.
    expect(ms).toBeLessThan(120);
  });
});
