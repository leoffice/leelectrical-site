import { describe, expect, it } from "vitest";
import {
  CHS_COLUMNS,
  CHS_PDF_HEADERS,
  canApprove,
  canEditPunch,
  canUnlock,
  chsColumnMatch,
  buildChsWeek,
  clockPunch,
  createClockState,
  foldOfflineQueue,
  gpsFlag,
  missedClockOutAt,
  missedClockOutFlag,
  pinAccepted,
  resolvePunchTime,
  startOfPayWeek,
} from "../src/lib/timeTrackV1.js";

describe("time track v1", () => {
  it("treats an offline in and out as one shift", () => {
    const shifts = foldOfflineQueue([
      { type: "in", offline: true, at: 1 },
      { type: "out", offline: true, at: 2 },
    ]);
    expect(shifts).toHaveLength(1);
    expect(shifts[0].offline).toBe(true);
    expect(shifts[0].out.at).toBe(2);
  });

  it("matches the CHS weekly columns", () => {
    const match = chsColumnMatch(CHS_COLUMNS);
    expect(match.pass).toBe(true);
    expect(match.missing).toEqual([]);
    expect(chsColumnMatch(["Team member", "Mon"]).pass).toBe(false);
  });

  it("caps a missed clock-out at midnight when that is sooner than 12 hours", () => {
    const start = new Date(2026, 10, 2, 20, 0, 0).getTime();
    const end = missedClockOutAt(start);
    expect(new Date(end).getDate()).toBe(3);
    expect(new Date(end).getHours()).toBe(0);
    expect(end - start).toBeLessThan(12 * 60 * 60 * 1000);
  });

  it("flags a punch more than half a mile from the job", () => {
    const job = { lat: 40.668, lng: -73.942 };
    const near = gpsFlag({ lat: 40.6682, lng: -73.942 }, job);
    const far = gpsFlag({ lat: 40.69, lng: -73.942 }, job);
    expect(near.flagged).toBe(false);
    expect(far.flagged).toBe(true);
  });

  it("keeps device time and flags a server gap over 10 minutes", () => {
    const deviceAt = 1_000_000;
    const ok = resolvePunchTime(deviceAt, deviceAt + 5 * 60 * 1000);
    const bad = resolvePunchTime(deviceAt, deviceAt + 11 * 60 * 1000);
    expect(ok.at).toBe(deviceAt);
    expect(ok.flagged).toBe(false);
    expect(bad.flagged).toBe(true);
    expect(bad.at).toBe(deviceAt);
  });

  it("lets only Levi approve, unlock, or edit after approval", () => {
    expect(canApprove("worker")).toBe(false);
    expect(canApprove("levi")).toBe(true);
    expect(canUnlock("levi")).toBe(true);
    expect(canEditPunch({ role: "worker", status: "open", isPast: true })).toBe(false);
    expect(canEditPunch({ role: "levi", status: "approved", isPast: true })).toBe(true);
    expect(canEditPunch({ role: "levi", status: "locked", isPast: true })).toBe(false);
  });

  it("builds a Monday–Friday sheet and puts hours over 40 into OT", () => {
    const week = startOfPayWeek(new Date(2026, 10, 4, 15, 0, 0).getTime());
    const day = (offset) => week + offset * 86400000 + 8 * 3600000;
    const punch = (offset, hours) => ({
      employeeId: "a",
      startedAt: day(offset, hours),
      durationMs: hours * 3600000,
    });
    const sheet = buildChsWeek(
      [punch(0, 10), punch(1, 10), punch(2, 10), punch(3, 10), punch(4, 5), punch(5, 8)],
      [{ id: "a", name: "Simon" }],
      week,
    );
    expect(sheet.columns).toEqual(CHS_COLUMNS);
    expect(sheet.rows[0].teamMember).toBe("Simon");
    expect(sheet.rows[0].days).toEqual([10, 10, 10, 10, 5]);
    expect(sheet.rows[0].regular).toBe(40);
    expect(sheet.rows[0].ot).toBe(5);
    expect(sheet.rows[0].totalPaid).toBe(45);
  });

  it("starts the pay week on Monday", () => {
    const wed = new Date(2026, 10, 4, 15, 0, 0).getTime();
    const start = new Date(startOfPayWeek(wed));
    expect(start.getDay()).toBe(1);
    expect(start.getDate()).toBe(2);
  });

  it("matches the columns on the CHS payroll sheet", () => {
    expect(chsColumnMatch(CHS_PDF_HEADERS)).toEqual({
      pass: true,
      missing: [],
      expected: CHS_COLUMNS,
    });
    expect(CHS_PDF_HEADERS).toEqual(CHS_COLUMNS);
  });

  it("syncs an airplane-mode in and out into one shift", () => {
    const job = { lat: 40.668, lng: -73.942 };
    let state = createClockState();
    state = clockPunch(state, {
      type: "in",
      employeeId: "a",
      jobId: "job",
      deviceAt: 1_000_000,
      serverAt: 1_000_000,
      lat: job.lat,
      lng: job.lng,
      jobPoint: job,
      offline: true,
    });
    state = clockPunch(state, {
      type: "out",
      employeeId: "a",
      jobId: "job",
      deviceAt: 2_000_000,
      serverAt: 2_000_000,
      lat: job.lat,
      lng: job.lng,
      jobPoint: job,
      offline: true,
    });
    const shifts = foldOfflineQueue([
      { type: "in", offline: true, at: state.shifts[0].in.at },
      { type: "out", offline: true, at: state.shifts[0].out.at },
    ]);
    expect(state.shifts).toHaveLength(1);
    expect(state.open).toBeNull();
    expect(shifts).toHaveLength(1);
    expect(shifts[0].offline).toBe(true);
  });

  it("clocks in, switches job, and clocks out on one pin", () => {
    expect(pinAccepted("1234", "1234")).toBe(true);
    expect(pinAccepted("1234", "9999")).toBe(false);
    const job = { lat: 40.668, lng: -73.942 };
    let state = createClockState();
    const base = {
      employeeId: "a",
      deviceAt: 5_000_000,
      serverAt: 5_000_000,
      lat: job.lat,
      lng: job.lng,
      jobPoint: job,
    };
    state = clockPunch(state, { ...base, type: "in", jobId: "one" });
    state = clockPunch(state, { ...base, type: "switch", jobId: "two", deviceAt: 6_000_000, serverAt: 6_000_000 });
    state = clockPunch(state, { ...base, type: "out", jobId: "two", deviceAt: 7_000_000, serverAt: 7_000_000 });
    expect(state.shifts).toHaveLength(2);
    expect(state.shifts[0].in.jobId).toBe("one");
    expect(state.shifts[1].in.jobId).toBe("two");
    expect(state.open).toBeNull();
  });

  it("flags a missed clock-out and leaves it editable", () => {
    const started = new Date(2026, 10, 2, 20, 0, 0).getTime();
    const flag = missedClockOutFlag({ in: { at: started }, out: null }, started + 20 * 3600000);
    expect(flag.flagged).toBe(true);
    expect(flag.editable).toBe(true);
    expect(flag.suggestedOut).toBe(missedClockOutAt(started));
  });
});
