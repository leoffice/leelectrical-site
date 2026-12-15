// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from "vitest";
import {
  clearCalendarPick,
  consumeCalendarPick,
  findEventForInsight,
  peekCalendarPick,
  resolveCalendarPick,
  stashCalendarPick,
} from "../src/lib/calendarNavigate.js";
import { isInspectionEvent, eventChipClassName, GCAL_RED_COLOR_ID } from "../src/lib/calendarEventStyle.js";
import { weekOffsetForDate, mondayOf, ymd } from "../src/lib/calendarWeek.js";

describe("open schedule calendar → event", () => {
  beforeEach(() => {
    try {
      sessionStorage.clear();
    } catch {
      /* ignore */
    }
  });

  it("findEventForInsight prefers job calEventId", () => {
    const events = [
      { id: "ev-other", summary: "Other", start: "2026-08-15T14:00" },
      { id: "ev-insp", summary: "Inspection appointment · 2:00 PM", start: "2026-08-15T14:00", colorId: "11" },
    ];
    const hit = findEventForInsight(
      { dateTime: "2026-08-15T14:00", appointmentType: "inspection" },
      { calEventId: "ev-insp" },
      events
    );
    expect(hit?.id).toBe("ev-insp");
  });

  it("findEventForInsight uses appliedEventId then same-time inspection match", () => {
    const events = [{ id: "pending-9", summary: "Inspection", start: "2026-08-15T14:00", colorId: "11" }];
    expect(
      findEventForInsight({ dateTime: "2026-08-15T14:00", appliedEventId: "pending-9" }, null, events)?.id
    ).toBe("pending-9");
    expect(findEventForInsight({ dateTime: "2026-08-15T14:00" }, null, events)?.id).toBe("pending-9");
  });

  it("findEventForInsight does not treat a random same-day event as already on calendar", () => {
    const events = [
      {
        id: "2olutojquq5b1up2nvut8m3btc_20260831T140000Z",
        summary: "Do you still want to keep the accounts active",
        start: "2026-08-31T10:00:00-04:00",
      },
    ];
    const hit = findEventForInsight(
      {
        dateTime: "2026-08-31T10:30",
        address: "1337 PRESIDENT ST, BROOKLYN, NY 11213",
        appointmentType: "inspection",
      },
      null,
      events
    );
    expect(hit).toBeNull();
  });

  it("findEventForInsight same-day still matches a real inspection by keyword", () => {
    const events = [
      { id: "ev-noise", summary: "Standup", start: "2026-08-31T09:00" },
      {
        id: "ev-insp",
        summary: "Con Edison inspection — 10:30 AM",
        start: "2026-08-31T10:30",
        location: "1337 President St",
      },
    ];
    const hit = findEventForInsight(
      { dateTime: "2026-08-31T10:30", address: "1337 PRESIDENT ST", appointmentType: "inspection" },
      null,
      events
    );
    expect(hit?.id).toBe("ev-insp");
  });

  it("stashCalendarPick survives for Today consume", () => {
    stashCalendarPick("ev-99");
    expect(consumeCalendarPick()).toBe("ev-99");
    expect(consumeCalendarPick()).toBe("");
  });

  it("stashCalendarPick keeps focusDate until cleared (no early consume race)", () => {
    stashCalendarPick("ev-city", { focusDate: "2026-07-30" });
    const peek = peekCalendarPick();
    expect(peek).toEqual({ eventId: "ev-city", focusDate: "2026-07-30" });
    // Still there — Today must wait for events before clearing
    expect(peekCalendarPick()?.eventId).toBe("ev-city");
    clearCalendarPick();
    expect(peekCalendarPick()).toBe(null);
  });

  it("resolveCalendarPick finds event by id, then same-day inspection fallback", () => {
    const events = [
      { id: "ev-a", summary: "Estimate", start: "2026-07-30T09:00" },
      { id: "ev-insp", summary: "City electrical inspection — 10:15 AM", start: "2026-07-30T10:15", colorId: "11" },
    ];
    expect(resolveCalendarPick(events, { eventId: "ev-insp", focusDate: "2026-07-30" })?.event?.id).toBe(
      "ev-insp"
    );
    // Stale id + focus day → prefer inspection on that day
    expect(resolveCalendarPick(events, { eventId: "gone", focusDate: "2026-07-30" })?.event?.id).toBe(
      "ev-insp"
    );
    // Date only
    expect(resolveCalendarPick(events, { eventId: "", focusDate: "2026-07-30" })?.event?.id).toBe("ev-insp");
  });
});

describe("inspection light translucent red", () => {
  it("detects colorId 11 and inspection titles", () => {
    expect(isInspectionEvent({ colorId: GCAL_RED_COLOR_ID, summary: "X" })).toBe(true);
    expect(isInspectionEvent({ summary: "Inspection appointment · 9:30 AM" })).toBe(true);
    expect(isInspectionEvent({ summary: "Estimate — Jane" })).toBe(false);
  });

  it("marks Con Ed meter install titles red (Winthrop-class)", () => {
    // Live Winthrop title pattern after email-insight recommend
    expect(isInspectionEvent({ summary: "Meter installation — 8:00 AM" })).toBe(true);
    expect(isInspectionEvent({ summary: "Meter install · 417 Winthrop" })).toBe(true);
    expect(isInspectionEvent({ summary: "Service call — Jane" })).toBe(false);
  });

  it("chip class uses translucent red for inspections", () => {
    const cls = eventChipClassName({ summary: "Inspection", colorId: "11" }, { selected: false });
    expect(cls).toMatch(/bg-red-500\/15/);
    expect(cls).not.toMatch(/bg-red-600/);
  });

  it("selected inspection keeps translucent red + ring", () => {
    const cls = eventChipClassName({ summary: "Inspection", colorId: "11" }, { selected: true });
    expect(cls).toMatch(/bg-red-500\/15/);
    expect(cls).toMatch(/ring-2/);
  });

  it("meter install chip is translucent red when colorId set", () => {
    const cls = eventChipClassName(
      { summary: "Meter installation — 8:00 AM", colorId: GCAL_RED_COLOR_ID },
      { selected: false }
    );
    expect(cls).toMatch(/bg-red-500\/15/);
  });
});

describe("weekOffsetForDate", () => {
  it("returns 0 for a day in the current work week", () => {
    const mon = mondayOf(new Date("2026-07-10T12:00:00"));
    expect(weekOffsetForDate(ymd(mon), mon)).toBe(0);
  });

  it("returns 1 for next week", () => {
    const mon = mondayOf(new Date("2026-07-06T12:00:00"));
    expect(weekOffsetForDate("2026-07-13", mon)).toBe(1);
  });
});
