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
  lookupPhoneFrom,
  spokenPhone,
  shortAddress,
  spokenConfirm,
  isPlaceholderName,
  dialWasMiss,
  sanitizeApt,
  shouldBookFromWebhook,
  findExistingHelenBook,
  helenSlotKey,
  eventMs,
} from "../../netlify/functions/lib/helenIntake.mjs";

describe("helenIntake", () => {
  it("matches US phones on last 10 digits", () => {
    expect(phonesMatch("+12196140913", "219-614-0913")).toBe(true);
    expect(phonesMatch("2196140913", "7185941850")).toBe(false);
    expect(last10("+1 (219) 614-0913")).toBe("2196140913");
  });

  it("reads caller ID from Bland from/phone_number when phone is empty", () => {
    expect(lookupPhoneFrom({ from: "+16469207217" })).toBe("+16469207217");
    expect(lookupPhoneFrom({ phone_number: "6469207217" })).toBe("6469207217");
    expect(lookupPhoneFrom({ phone: "2196140913", from: "+16469207217" })).toBe("2196140913");
    expect(spokenPhone("+16469207217")).toBe("646 920 7217");
    expect(shortAddress("189 Windzer Way, Hillsdale, New Jersey 07205")).toBe("189 Windzer Way");
    expect(isPlaceholderName("Caller")).toBe(true);
    expect(isPlaceholderName("Levy Kumer")).toBe(false);
    expect(
      spokenConfirm({
        found: true,
        name: "Levy Kumer",
        address: "189 Windzer Way, Hillsdale NJ",
        callerId: "+16469207217",
        byName: true,
      }),
    ).toBe("I see from your caller ID. Am I talking to Levy Kumer? Are you calling regarding 189 Windzer Way, or is this a new service?");
    expect(
      spokenConfirm({
        found: true,
        name: "",
        address: "189 Windzer Way, Hillsdale NJ",
        callerId: "+16469207217",
      }),
    ).toBe("May I have your name? Are you calling regarding 189 Windzer Way, or is this a new service?");
    expect(
      spokenConfirm({
        found: true,
        name: "Caller",
        address: "189 Windzer Way",
      }),
    ).toBe("May I have your name? Are you calling regarding 189 Windzer Way, or is this a new service?");
    expect(spokenConfirm({ found: true, name: "", address: "" })).toBe("May I have your name?");
  });

  it("parses clock hours the way Helen should say them", () => {
    expect(parseClock("10:00")).toEqual({ hour: 10, minute: 0 });
    expect(parseClock("11 AM")).toEqual({ hour: 11, minute: 0 });
    expect(parseClock("1:00 PM")).toEqual({ hour: 13, minute: 0 });
    expect(parseClock("9:30")).toEqual({ hour: 9, minute: 30 });
    expect(spokenHour(11, 0)).toBe("11 am");
    expect(spokenHour(13, 0)).toBe("1 pm");
    expect(spokenHour(16, 0)).toBe("4 pm");
    expect(spokenHour(9, 30)).toBe("9:30 am");
    expect(spokenWindowsLine([{ spoken: "I have hours for tomorrow, between 9 and 12, at 2, or between 4 and 5." }])).not.toMatch(/4:00|12:00|2:00/);
    expect(dialWasMiss({ status: "no-answer" })).toBe(true);
    expect(dialWasMiss({ status: "completed", durationSec: 8 })).toBe(false);
    expect(dialWasMiss({ status: "completed", answeredBy: "machine_start" })).toBe(true);
    expect(dialWasMiss({ status: "completed", durationSec: 45 })).toBe(false);
    expect(dialWasMiss({ status: "completed", durationSec: 4 })).toBe(false);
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

  it("treats a pending Helen start without timezone as busy", () => {
    const events = [{ start: "2026-09-16T09:30", end: "2026-09-16T10:30" }];
    expect(eventMs(events[0])).toBeTruthy();
    expect(slotBusy({ events, ymd: "2026-09-16", hour: 9, minute: 30 })).toBe(true);
  });

  it("does not re-book after the call already booked, and ignores a clock leaked into apt", () => {
    expect(sanitizeApt("09:30")).toBe("");
    expect(sanitizeApt("2B")).toBe("2B");
    expect(shouldBookFromWebhook({ bookedOnCall: true, date: "2026-09-16", time: "09:30" })).toBe(false);
    expect(shouldBookFromWebhook({ bookedOnCall: false, date: "2026-09-16", time: "09:30" })).toBe(true);
    expect(shouldBookFromWebhook({ date: "", time: "" })).toBe(false);
    const jobs = [
      {
        id: "local-1",
        source: "helen",
        phone: "12345678910",
        personName: "Fold You",
        helenSlot: "2026-09-16T09:30",
        helenCallId: "dc9c",
      },
    ];
    expect(
      findExistingHelenBook(jobs, { phone: "12345678910", start: "2026-09-16T09:30" })?.id,
    ).toBe("local-1");
    expect(helenSlotKey({ phone: "12345678910", start: "2026-09-16T09:30" })).toContain("09:30");
    const p = appointmentPayload({
      name: "Fold You",
      address: "189 Windsor Way",
      apt: "09:30",
      issue: "Can't find light switch",
      start: "2026-09-16T09:30",
    });
    expect(p.location).toBe("189 Windsor Way");
    expect(p.location).not.toMatch(/Apt/);
    const lead = extractCallLead({
      call_id: "dc9c",
      from: "+16469207217",
      analysis: {
        name: "Fold You",
        apt: "09:30",
        preferred_date: "2026-09-16",
        preferred_time: "09:30",
        booked_on_call: true,
      },
    });
    expect(lead.apt).toBe("");
    expect(lead.bookedOnCall).toBe(true);
    expect(shouldBookFromWebhook(lead)).toBe(false);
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
    expect(days[0].spoken).toContain("tomorrow");
    expect(days[0].spoken).not.toMatch(/16th|September|the 16/);
    expect(days[0].spoken).toContain("I have an appointment");
    expect(days[0].spoken).toMatch(/between 9 and 12/);
    expect(days[0].spoken).not.toMatch(/4:00|9:30 AM|12:00/);
    expect(days[0].spoken).toMatch(/between 2 and 5/);
    expect(spokenWindowsLine(days)).toBe(days[0].spoken);
    expect(spokenDay("2026-09-16", "2026-09-15")).toBe("tomorrow");
    expect(spokenDay("2026-09-17", "2026-09-15")).toBe("Thursday");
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
