// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { buildOfficeReport } from "../src/lib/officeReport.js";
import {
  OFFICE_REPORT_FEEDBACK_KEY,
  snoozeOfficeRow,
  ignoreOfficeRow,
  doneOfficeRow,
  isOfficeRowHidden,
  clearOfficeRowFeedback,
  replaceOfficeFeedbackLocal,
} from "../src/lib/officeReportFeedback.js";

beforeEach(() => {
  try {
    localStorage.removeItem(OFFICE_REPORT_FEEDBACK_KEY);
  } catch {
    /* jsdom */
  }
  replaceOfficeFeedbackLocal({});
});

describe("officeReportFeedback", () => {
  it("snoozes then reappears after until", () => {
    const now = new Date("2026-08-20T12:00:00");
    snoozeOfficeRow("row-a", 3, now);
    expect(isOfficeRowHidden("row-a", now)).toBe(true);
    expect(isOfficeRowHidden("row-a", new Date("2026-08-24T12:00:00"))).toBe(false);
  });

  it("ignore and done stay hidden", () => {
    ignoreOfficeRow("row-b");
    doneOfficeRow("row-c");
    expect(isOfficeRowHidden("row-b")).toBe(true);
    expect(isOfficeRowHidden("row-c")).toBe(true);
    clearOfficeRowFeedback("row-b");
    expect(isOfficeRowHidden("row-b")).toBe(false);
  });
});

describe("buildOfficeReport", () => {
  const today = "2026-08-20";

  it("lists unpaid emailed invoices and progress payments", () => {
    const jobs = [
      {
        id: "j1",
        customer: "Seewald",
        invoiceNo: "231595",
        amount: 10700,
        invoiceHistory: [{ kind: "Invoice #231595 emailed", date: "2026-08-14" }],
        invoiceEmailedAt: "2026-08-14",
      },
      {
        id: "j2",
        customer: "Beth Rivkah",
        invoiceNo: "251825",
        amount: 15000,
        paid: true,
        payments: [{ id: "p1", amount: 15000, method: "ACH", ref: "1139", date: "2026-08-18" }],
        invoiceHistory: [{ kind: "Invoice #251825 emailed", date: "2026-08-10" }],
      },
      {
        id: "j3",
        customer: "Drizin",
        estimateNo: "25478",
        amount: 450,
        invoiceHistory: [{ kind: "Estimate #25478 emailed", date: "2026-08-01" }],
      },
      {
        id: "j4",
        customer: "izzy",
        serviceAddress: "1127 Lincoln Pl",
        paperwork: { coned: { caseNumber: "MC-941412", customerTodos: [{ title: "Application for Service", status: "pending" }] } },
      },
    ];

    const report = buildOfficeReport(jobs, [], [], { today });
    expect(report.unpaid.some((r) => r.jobId === "j1")).toBe(true);
    expect(report.progress.week.payments.some((r) => r.jobId === "j2")).toBe(true);
    expect(report.estimates.some((r) => r.jobId === "j3")).toBe(true);
    expect(report.coned.some((r) => r.jobId === "j4")).toBe(true);
    expect(report.raw.unpaidSum90).toBeGreaterThan(0);
  });

  it("hides done rows from chase lists", () => {
    const jobs = [
      {
        id: "j1",
        customer: "Seewald",
        invoiceNo: "231595",
        amount: 10700,
        invoiceHistory: [{ kind: "Invoice #231595 emailed", date: "2026-08-14" }],
      },
    ];
    const before = buildOfficeReport(jobs, [], [], { today });
    expect(before.unpaid.length).toBe(1);
    doneOfficeRow(before.unpaid[0].id);
    const after = buildOfficeReport(jobs, [], [], { today });
    expect(after.unpaid.length).toBe(0);
    expect(after.raw.unpaid30Count).toBe(1);
  });

  it("filters with an injected feedback map (morning / host path)", () => {
    const jobs = [
      {
        id: "j1",
        customer: "Seewald",
        invoiceNo: "231595",
        amount: 10700,
        invoiceHistory: [{ kind: "Invoice #231595 emailed", date: "2026-08-14" }],
      },
    ];
    const before = buildOfficeReport(jobs, [], [], { today });
    const id = before.unpaid[0].id;
    const after = buildOfficeReport(jobs, [], [], {
      today,
      feedbackMap: { [id]: { status: "ignored", at: "2026-09-02T12:00:00.000Z" } },
    });
    expect(after.unpaid.length).toBe(0);
    expect(after.raw.unpaid30Count).toBe(1);
  });
});
