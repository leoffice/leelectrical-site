import { describe, expect, it } from "vitest";
import {
  appointmentPayload,
  extractCallLead,
  isAfterHours,
  isBlandCallPayload,
  isClosedDay,
  isManagementName,
  last10,
  leadJob,
  matchCustomers,
  namesLooseMatch,
  openSlots,
  openWindows,
  parseClock,
  parseColor,
  parseDateWord,
  phonesMatch,
  serviceFee,
  slotBusy,
  spokenDay,
  spokenDocs,
  spokenHour,
  spokenWindowsLine,
  canCreateCustomer,
  customerRecord,
  moneySpeak,
  matchDocs,
  publicDoc,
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

  it("groups free hours into windows around a booked appointment", () => {
    const events = [
      {
        start: "2026-09-16T13:00:00-04:00",
        end: "2026-09-16T14:00:00-04:00",
      },
    ];
    const days = openWindows({
      events,
      fromYmd: "2026-09-16",
      todayYmd: "2026-09-15",
      days: 1,
      nowMs: Date.parse("2026-09-15T12:00:00-04:00"),
    });
    expect(days[0].spoken).toContain("tomorrow, the 16th");
    expect(days[0].spoken).toContain("I have an appointment");
    expect(days[0].spoken).toMatch(/between 9:30 and 12/);
    expect(days[0].spoken).toMatch(/between 2 and 5/);
    expect(spokenWindowsLine(days)).toBe(days[0].spoken);
    expect(spokenDay("2026-09-16", "2026-09-15")).toBe("tomorrow, the 16th");
  });

  it("recognizes a management company and skips inventing billing", () => {
    expect(isManagementName("ABC Management")).toBe(true);
    expect(isManagementName("Maple Street Apartments")).toBe(true);
    expect(isManagementName("Levy Kumer")).toBe(false);
    const hits = matchCustomers(
      [{ name: "ABC Management", businessName: "ABC Management", phone: "7185550100" }],
      { name: "ABC Management" }
    );
    expect(hits[0].businessName).toBe("ABC Management");
  });

  it("uses after-hours fee of 265 and weekday fee of 225", () => {
    expect(serviceFee({ afterHours: false }).amount).toBe(225);
    expect(serviceFee({ afterHours: true }).amount).toBe(265);
    expect(isAfterHours({ ymd: "2026-09-16", hour: 11 })).toBe(false);
    expect(isAfterHours({ ymd: "2026-09-20", hour: 11 })).toBe(true); // Sunday
    expect(parseColor("blue")).toBe("9");
    expect(parseColor("tomato")).toBe("11");
  });

  it("puts tech and access notes on the calendar description", () => {
    const p = appointmentPayload({
      name: "ABC Management",
      phone: "7185550100",
      address: "100 Ocean Parkway",
      apt: "4C",
      issue: "no power",
      start: "2026-09-16T11:00",
      companyName: "ABC Management",
      superPhone: "7185550999",
      lockbox: "4455",
      techNotes: "Dog in yard",
    });
    expect(p.description).toContain("Super: 7185550999");
    expect(p.description).toContain("Lockbox: 4455");
    expect(p.description).toContain("Dog in yard");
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

  it("speaks invoices and estimates for Helen", () => {
    expect(moneySpeak(225)).toBe("$225");
    expect(moneySpeak(11000.5)).toBe("$11,000.50");
    const inv = publicDoc({
      id: "j1",
      invoiceNo: "251856",
      amount: 225,
      openBalance: 225,
      email: "levy@example.com",
      customer: "Levy Kumer",
    });
    expect(inv.kind).toBe("invoice");
    expect(inv.spoken).toContain("Invoice 251856");
    expect(inv.spoken).toContain("$225");
    const est = publicDoc({
      id: "j2",
      estimateNo: "25478",
      amount: 11000,
      customer: "Levy Kumer",
    });
    expect(est.kind).toBe("estimate");
    expect(est.spoken).toContain("Estimate 25478");
    const hits = matchDocs(
      [
        { id: "j1", invoiceNo: "251856", amount: 225, openBalance: 225, phone: "2196140913" },
        { id: "j2", estimateNo: "25478", amount: 11000, phone: "2196140913" },
        { id: "j3", title: "no docs", phone: "2196140913" },
        { id: "j4", invoiceNo: "999", amount: 1, phone: "7185550100", customer: "Daniel Levy" },
      ],
      { phone: "+12196140913", name: "Levy Kumer" }
    );
    expect(hits.map((j) => j.id)).toEqual(["j1", "j2"]);
    expect(spokenDocs(hits.map(publicDoc))).toContain("Invoice 251856");
    const rec = customerRecord({
      name: "Levy Kumer",
      phone: "219-614-0913",
      email: "levy@example.com",
      address: "275 Rockaway Parkway",
    });
    expect(rec.id).toBe("helen-2196140913");
    expect(rec.personName).toBe("Levy Kumer");
    expect(rec.source).toBe("helen");
    expect(canCreateCustomer({ name: "Levy Kumer", phone: "2196140913" })).toBe(true);
    expect(canCreateCustomer({ name: "Caller", phone: "2196140913" })).toBe(false);
    expect(canCreateCustomer({ name: "Levy Kumer" })).toBe(false);
    expect(canCreateCustomer({})).toBe(false);
  });
});
