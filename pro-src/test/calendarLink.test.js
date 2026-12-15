import { describe, expect, it } from "vitest";
import {
  calendarUpsertDescription,
  eventForJob,
  googleCalendarOpenUrl,
  isCalendarUnlinkCommand,
  isProductCalendarMarker,
  jobCalendarLinkState,
  mergePendingCalendarEvents,
  parseCalendarUpsertResult,
  promotePendingCalendarEvent,
  searchCalendarEvents,
  suggestAppointmentsForJob,
  suggestJobsForEvent,
  withJobLink,
} from "../src/lib/calendarLink.js";
import { paperworkPillTone } from "../src/lib/paperwork.js";

describe("calendar description preserve (P0 data-loss)", () => {
  it("detects product markers vs real user notes", () => {
    expect(isProductCalendarMarker("Created in LE Pro")).toBe(true);
    expect(isProductCalendarMarker("Linked from LE Pro")).toBe(true);
    expect(isProductCalendarMarker("Scheduled from LE Pro")).toBe(true);
    expect(isProductCalendarMarker("")).toBe(true);
    expect(
      isProductCalendarMarker(
        "Emergency service\nBilling: 12 Main\n$225\nleJobId:J-1"
      )
    ).toBe(false);
  });

  it("preserves user notes when updating an existing Google event", () => {
    const desc = calendarUpsertDescription({
      notes: "Emergency service call — bill 12 Main St — $225",
      calEventId: "gcal-real-event-1",
      createFallback: "Created in LE Pro",
    });
    expect(desc).toBe("Emergency service call — bill 12 Main St — $225");
    expect(desc).not.toMatch(/Created in LE Pro/i);
  });

  it("omits description (null) when linking existing event with no notes — no clobber", () => {
    expect(
      calendarUpsertDescription({
        notes: "",
        calEventId: "gcal-real-event-1",
        createFallback: "Created in LE Pro",
      })
    ).toBeNull();
    // Marker-only notes against an existing event must also be omitted.
    expect(
      calendarUpsertDescription({
        notes: "Created in LE Pro\nleJobId:J-1",
        calEventId: "gcal-real-event-1",
        createFallback: "Created in LE Pro",
      })
    ).toBeNull();
  });

  it("new events may still use create fallback when notes empty", () => {
    expect(
      calendarUpsertDescription({
        notes: "",
        calEventId: "",
        createFallback: "Created in LE Pro",
      })
    ).toBe("Created in LE Pro");
    // Pending optimistic ids are treated as new (not yet on Google).
    expect(
      calendarUpsertDescription({
        notes: "",
        calEventId: "pending-99",
        createFallback: "Created in LE Pro",
      })
    ).toBe("Created in LE Pro");
  });

  it("strips legacy leJobId tags but keeps the real notes", () => {
    expect(
      calendarUpsertDescription({
        notes: "Bill to: 9 Oak Ave\nleJobId:J-1",
        calEventId: "ev-abc",
      })
    ).toBe("Bill to: 9 Oak Ave");
  });
});

describe("calendar link state", () => {
  const job = { id: "J-1", calEventId: "" };
  const events = [];

  it("parses calendar_upsert result eventId", () => {
    expect(parseCalendarUpsertResult(JSON.stringify({ eventId: "abc123" }))?.eventId).toBe("abc123");
  });

  it("pending while calendar_upsert is queued", () => {
    const st = jobCalendarLinkState(
      { ...job, calEventId: "pending-99" },
      [
        {
          id: "pending-99",
          summary: "Inspection",
          start: "2099-01-01T09:00",
          // Legacy shape may still appear on old pending rows; link state must tolerate it.
          description: "Created in LE Pro\nleJobId:J-1",
        },
      ],
      [{ type: "calendar_upsert", jobId: "J-1", status: "working" }]
    );
    expect(st.pending).toBe(true);
    expect(st.confirmed).toBe(false);
    expect(paperworkPillTone({ step: "Inspection appointment", hasDate: true, isInspection: true, calendarConfirmed: st.confirmed, calendarPending: st.pending })).toBe("orange");
  });

  it("confirmed green when calendar_upsert is done", () => {
    const st = jobCalendarLinkState(
      { ...job, calEventId: "pending-99" },
      [],
      [
        {
          type: "calendar_upsert",
          jobId: "J-1",
          status: "done",
          result: JSON.stringify({ eventId: "google-ev-1" }),
        },
      ]
    );
    expect(st.confirmed).toBe(true);
    expect(st.pending).toBe(false);
    expect(paperworkPillTone({ step: "Inspection appointment", hasDate: true, isInspection: true, calendarConfirmed: st.confirmed, calendarPending: st.pending })).toBe("green");
  });

  it("red when inspection date set but no appointment", () => {
    const st = jobCalendarLinkState(job, events, []);
    expect(st.confirmed).toBe(false);
    expect(st.pending).toBe(false);
    expect(paperworkPillTone({ step: "Inspection appointment", hasDate: true, isInspection: true, calendarConfirmed: st.confirmed, calendarPending: st.pending })).toBe("red");
  });

  it("stays unlinked after explicit unlink — ignores leJobId tag on other events", () => {
    const ev = {
      id: "ev-other",
      summary: "Service call",
      start: "2026-08-01T10:00",
      description: "Other visit\nleJobId:J-1",
    };
    const unlinked = { ...job, _calUnlinked: true, calDismissedEventIds: ["ev-other"] };
    expect(eventForJob(unlinked, [ev])).toBe(null);
    const st = jobCalendarLinkState(unlinked, [ev], []);
    expect(st.confirmed).toBe(false);
    expect(st.pending).toBe(false);
  });

  it("detects calendar unlink commands", () => {
    expect(isCalendarUnlinkCommand({ idempotencyKey: "calunlink:abc" })).toBe(true);
    expect(isCalendarUnlinkCommand({ idempotencyKey: "callink:abc:J-1" })).toBe(false);
  });

  it("ignores stale link commands after explicit unlink", () => {
    const unlinked = { ...job, _calUnlinked: true, calEventId: "" };
    const st = jobCalendarLinkState(unlinked, [], [
      {
        type: "calendar_upsert",
        jobId: "J-1",
        status: "done",
        result: JSON.stringify({ eventId: "google-ev-1" }),
        idempotencyKey: "callink:google-ev-1:J-1",
      },
    ]);
    expect(st.confirmed).toBe(false);
    expect(st.pending).toBe(false);
  });

  it("searchCalendarEvents keeps appointments within this year through one year ahead", () => {
    const now = new Date("2026-07-09T12:00:00Z");
    const events = [
      { id: "old", summary: "Arthur Koptiv visit", start: "2025-12-15T10:00", location: "9 Oak" },
      { id: "new", summary: "Arthur Koptiv return", start: "2026-03-15T10:00", location: "9 Oak" },
      { id: "far", summary: "Arthur Koptiv future", start: "2028-03-15T10:00", location: "9 Oak" },
    ];
    const hits = searchCalendarEvents(events, "arthur", now);
    expect(hits.map((e) => e.id)).toEqual(["new"]);
  });

  it("suggests jobs matching calendar event", () => {
    const events = [
      { id: "e1", summary: "Peretz Chein — panel", location: "12 Main St", start: "2026-03-01T10:00" },
    ];
    const jobs = [
      { id: "J-1", customer: "Peretz Chein", address: "12 Main St, Brooklyn" },
      { id: "J-2", customer: "Other", address: "99 Oak" },
    ];
    expect(suggestJobsForEvent(events[0], jobs).map((j) => j.id)).toEqual(["J-1"]);
  });

  it("suggests appointments matching customer or address", () => {
    const events = [
      { id: "e1", summary: "Peretz Chein — panel", location: "12 Main St", start: "2026-03-01T10:00" },
      { id: "e2", summary: "Other client", location: "99 Oak Ave", start: "2026-03-02T10:00" },
    ];
    const hits = suggestAppointmentsForJob(
      { customer: "Peretz Chein", address: "12 Main St, Brooklyn" },
      events
    );
    expect(hits.map((e) => e.id)).toEqual(["e1"]);
  });

  it("googleCalendarOpenUrl uses day view without event, event link when id present", () => {
    const day = googleCalendarOpenUrl({ dateYmd: "2026-07-10" });
    expect(day).toContain("2026/07/10");
    expect(day).toContain("office%40leelectrical.us");
    const ev = googleCalendarOpenUrl({ event: { id: "abc123", start: "2026-07-10T09:00" } });
    expect(ev).toContain("calendar/event");
    expect(ev).toContain("eid=");
  });

  it("mergePendingCalendarEvents drops optimistic pending when real event already pulled", () => {
    const now = new Date("2026-07-10T12:00:00");
    const prev = [
      { id: "ev-orig", summary: "Meeting with Jose", start: "2026-07-10T09:00" },
      { id: "pending-1", summary: "Meeting with Jose", start: "2026-07-17T09:00", description: "dup" },
    ];
    const pulled = [
      { id: "ev-orig", summary: "Meeting with Jose", start: "2026-07-10T09:00" },
      { id: "gcal-real", summary: "Meeting with Jose", start: "2026-07-17T09:00", description: "dup" },
    ];
    const merged = mergePendingCalendarEvents(prev, pulled, now);
    expect(merged.map((e) => e.id).sort()).toEqual(["ev-orig", "gcal-real"]);
  });

  it("mergePendingCalendarEvents keeps pending until a real match arrives", () => {
    const now = new Date("2026-07-10T12:00:00");
    const prev = [{ id: "pending-2", summary: "New visit", start: "2026-07-20T11:00" }];
    const pulled = [{ id: "other", summary: "Other", start: "2026-07-20T11:00" }];
    const merged = mergePendingCalendarEvents(prev, pulled, now);
    expect(merged.map((e) => e.id).sort()).toEqual(["other", "pending-2"]);
  });

  it("mergePendingCalendarEvents drops stale pending drafts that never synced", () => {
    const now = new Date("2026-08-25T12:00:00");
    const oldTs = now.getTime() - 7 * 60 * 60 * 1000;
    const prev = [
      { id: "pending-" + oldTs, summary: "Inspection", start: "2026-08-27T08:00", location: "2801 Emmons" },
      { id: "pending-fresh", summary: "New visit", start: "2026-08-26T11:00" },
    ];
    const merged = mergePendingCalendarEvents(prev, [], now);
    expect(merged.map((e) => e.id)).toEqual(["pending-fresh"]);
  });

  it("promotePendingCalendarEvent removes all matching pendings", () => {
    const evs = [
      { id: "ev-orig", summary: "Meeting", start: "2026-07-10T09:00" },
      { id: "pending-a", summary: "Meeting", start: "2026-07-17T09:00" },
      { id: "pending-b", summary: "Meeting", start: "2026-07-17T09:00" },
    ];
    const next = promotePendingCalendarEvent(evs, "gcal-1", {
      summary: "Meeting",
      start: "2026-07-17T09:00",
      location: "x",
      description: "y",
    });
    expect(next.filter((e) => String(e.id).startsWith("pending-"))).toHaveLength(0);
    expect(next.find((e) => e.id === "gcal-1")).toBeTruthy();
    expect(next.find((e) => e.id === "ev-orig")).toBeTruthy();
  });
});