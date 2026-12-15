import { describe, expect, it } from "vitest";
import { buildOutsideMovements, calendarMovementKind, isOutsidePayment } from "../src/lib/outsideMovements.js";
import { buildCustomerTransactions, jobTxnRecency } from "../src/lib/customerTransactions.js";

describe("outsideMovements", () => {
  const now = new Date("2026-10-09T16:00:00-04:00");

  it("lists customer opens, outside pays, and calendar moves — newest first", () => {
    const jobs = [
      {
        id: "j1",
        customer: "Mendel",
        invoiceNo: "251859",
        serviceAddress: "481 Crown A2",
        payments: [
          { id: "p1", amount: 225, date: "2026-10-06", method: "Zelle", source: "customer" },
          { id: "p2", amount: 50, date: "2026-10-06", method: "Check", source: "qbo" },
        ],
      },
    ];
    const events = [
      {
        id: "ev1",
        summary: "Service call",
        start: "2026-10-06T11:00:00",
        created: "2026-10-05T12:00:00Z",
        location: "481 Crown",
      },
      {
        id: "ev2",
        summary: "Inspection",
        start: "2026-10-08T15:00:00",
        created: "2026-10-01T12:00:00Z",
        updated: "2026-10-08T14:00:00Z",
      },
    ];
    const views = [
      {
        id: "v1",
        at: "2026-10-09T14:00:00Z",
        docNo: "251859",
        customer: "Mendel",
        jobId: "j1",
        docKind: "invoice",
      },
    ];
    const rows = buildOutsideMovements({ jobs, events, views, now });
    expect(rows[0].kind).toBe("view");
    expect(rows[0].statusText).toBe("Opened");
    expect(rows[0].jobId).toBe("j1");
    expect(rows.some((r) => r.kind === "pay" && r.docNo === "251859")).toBe(true);
    expect(rows.some((r) => r.kind === "pay" && /qbo/i.test(String(r.method)))).toBe(false);
    expect(rows.find((r) => r.kind === "calendar_new")?.statusText).toBe("Booked");
    expect(rows.find((r) => r.kind === "calendar_change")?.statusText).toBe("Changed");
  });

  it("isOutsidePayment is true for pay-page / Sola / customer, false for QuickBooks books", () => {
    expect(isOutsidePayment({ source: "sola", amount: 100 })).toBe(true);
    expect(isOutsidePayment({ source: "pay-page", amount: 100 })).toBe(true);
    expect(isOutsidePayment({ fromCustomer: true, amount: 100 })).toBe(true);
    expect(isOutsidePayment({ source: "qbo", method: "Check", amount: 100 })).toBe(false);
  });

  it("calendarMovementKind is change when updated is more than a minute after created", () => {
    expect(
      calendarMovementKind({
        created: "2026-10-01T12:00:00Z",
        updated: "2026-10-01T12:00:10Z",
      })
    ).toBe("calendar_new");
    expect(
      calendarMovementKind({
        created: "2026-10-01T12:00:00Z",
        updated: "2026-10-08T14:00:00Z",
      })
    ).toBe("calendar_change");
  });
});

describe("History sorts by the real transaction day", () => {
  it("a job typed into QuickBooks today does not jump to the top", () => {
    const jobs = [
      {
        id: "old",
        customer: "Old Co",
        invoiceNo: "1001",
        invoiceDate: "2024-03-01",
        amount: 500,
        openBalance: 0,
        paid: true,
        _savedAt: Date.parse("2026-10-09T16:00:00-04:00"),
        updatedAt: Date.parse("2026-10-09T16:00:00-04:00"),
      },
      {
        id: "new",
        customer: "New Co",
        invoiceNo: "251859",
        invoiceDate: "2026-10-06",
        amount: 225,
        openBalance: 225,
        _savedAt: Date.parse("2026-10-06T12:00:00-04:00"),
      },
    ];
    const rows = buildCustomerTransactions(jobs, { filter: "invoices", sort: "new" });
    expect(rows.map((r) => r.docNo)).toEqual(["251859", "1001"]);
    expect(jobTxnRecency(jobs[0])).toBeLessThan(jobTxnRecency(jobs[1]));
  });
});
