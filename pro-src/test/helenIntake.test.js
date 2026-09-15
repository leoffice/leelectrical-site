import { describe, expect, it } from "vitest";
import {
  appointmentPayload,
  extractCallLead,
  isBlandCallPayload,
  isClosedDay,
  last10,
  leadJob,
  matchCustomers,
  namesLooseMatch,
  openSlots,
  parseClock,
  parseDateWord,
  phonesMatch,
  slotBusy,
  spokenHour,
  ymdAddDays,
} from "../../netlify/functions/lib/helenIntake.mjs";

describe("helenIntake", () => {
  it("matches US phones on last 10 digits", () => {
    expect(phonesMatch("+12196140913", "219-614-0913")).toBe(true);
    expect(phonesMatch("2196140913", "7185941850")).toBe(false);
    expect(last10("+1 (219) 614-0913")).toBe("2196140913");
  });

  it("parses clock hours the way Helen should say them", () => {
    expect(parseClock("10:00")).toEqual({ hour: 10, minute: 0 });
    expect(parseClock("11 AM")).toEqual({ hour: 11, minute: 0 });
    expect(parseClock("1:00 PM")).toEqual({ hour: 13, minute: 0 });
    expect(parseClock("9:30")).toEqual({ hour: 9, minute: 30 });
    expect(spokenHour(11, 0)).toBe("11:00 AM");
    expect(spokenHour(13, 0)).toBe("1:00 PM");
  });

  it("maps tomorrow and weekdays from a fixed today", () => {
    expect(parseDateWord("tomorrow", "2026-09-15")).toBe("2026-09-16");
    expect(parseDateWord("wednesday", "2026-09-15")).toBe("2026-09-16");
    expect(ymdAddDays("2026-09-15", 1)).toBe("2026-09-16");
  });

  it("closes Saturday and keeps Sunday emergency-only", () => {
    expect(isClosedDay("2026-09-19")).toBe(true); // Sat
    expect(isClosedDay("2026-09-20")).toBe(true); // Sun
    expect(isClosedDay("2026-09-20", { emergencySunday: true })).toBe(false);
    expect(isClosedDay("2026-09-16")).toBe(false); // Wed
  });

  it("does not double-book an occupied hour", () => {
    const events = [
      {
        start: "2026-09-16T11:00:00-04:00",
        end: "2026-09-16T12:00:00-04:00",
      },
    ];
    expect(slotBusy({ events, ymd: "2026-09-16", hour: 11, minute: 0 })).toBe(true);
    expect(slotBusy({ events, ymd: "2026-09-16", hour: 10, minute: 0 })).toBe(false);
    const slots = openSlots({
      events,
      fromYmd: "2026-09-16",
      days: 1,
      limit: 20,
      nowMs: Date.parse("2026-09-15T12:00:00-04:00"),
    });
    expect(slots.some((s) => s.time === "11:00")).toBe(false);
    expect(slots.some((s) => s.time === "10:00")).toBe(true);
    expect(slots.every((s) => s.end.endsWith(":00") || s.time === "09:30")).toBe(true);
  });

  it("pulls an existing customer by phone", () => {
    const hits = matchCustomers(
      [
        {
          name: "Levy Kumer",
          personName: "Levy Kumer",
          phone: "219-614-0913",
          email: "levy@example.com",
          billingAddress: "275 Rockaway Parkway",
        },
      ],
      { phone: "+12196140913" }
    );
    expect(hits[0].email).toBe("levy@example.com");
    expect(namesLooseMatch("Levy Kumer", "levy kumer")).toBe(true);
  });

  it("builds a 1-hour calendar payload with contact block", () => {
    const p = appointmentPayload({
      name: "Levy Kumer",
      phone: "2196140913",
      email: "levy@example.com",
      address: "275 Rockaway Parkway",
      apt: "2B",
      issue: "flickering lights",
      start: "2026-09-16T11:00",
    });
    expect(p.summary).toBe("Service call — Levy Kumer");
    expect(p.start).toBe("2026-09-16T11:00");
    expect(p.end).toBe("2026-09-16T12:00");
    expect(p.location).toContain("Apt 2B");
    expect(p.description).toContain("Email: levy@example.com");
    expect(p.description).toContain("flickering lights");
    expect(p.reminders[0].minutes).toBe(60);
  });

  it("saves a new-customer job for LE Pro", () => {
    const j = leadJob({
      name: "Levy Kumer",
      phone: "2196140913",
      email: "levy@example.com",
      address: "275 Rockaway Parkway",
      issue: "no power",
      start: "2026-09-16T11:00",
      jobId: "local-test",
    });
    expect(j.id).toBe("local-test");
    expect(j.source).toBe("helen");
    expect(j.status.Lead.s).toBe("done");
  });

  it("reads a Bland finished-call payload into a lead", () => {
    const lead = extractCallLead({
      call_id: "abc",
      from: "+17185941850",
      summary: "Tesla charger install",
      concatenated_transcript: "user: I need a Tesla charger\nassistant: What is the address?",
      analysis: {
        name: "Levy Kumer",
        email: "levy@example.com",
        address: "275 Rockaway Parkway",
        apt: "2B",
        issue: "Tesla charger",
        preferred_date: "2026-09-16",
        preferred_time: "11:00",
      },
    });
    expect(lead.phone).toContain("7185941850");
    expect(lead.name).toBe("Levy Kumer");
    expect(lead.date).toBe("2026-09-16");
    expect(lead.time).toBe("11:00");
    expect(isBlandCallPayload({ call_id: "abc", from: "+17185941850" })).toBe(true);
    expect(isBlandCallPayload({ op: "lookup", call_id: "abc" })).toBe(false);
  });
});
