import { describe, expect, it } from "vitest";
import {
  STATEMENT_TYPES,
  buildStatementModel,
  defaultSelectedIds,
  listStatementItems,
  statementFilename,
} from "../src/lib/statementDoc.js";
import { buildQbStatementPdf } from "../src/lib/statementPdf.js";
import {
  buildSendDocConfirm,
  canApproveSendConfirm,
  docAttachmentName,
  EMAIL_POLICY_KEEP,
  EMAIL_POLICY_ONCE,
} from "../src/lib/sendDocConfirm.js";

const jobs = [
  {
    id: "j1",
    invoiceNo: "231595",
    invoiceDate: "2026-01-10",
    customer: "Morgan Cash Inc",
    businessName: "Morgan Cash Inc",
    email: "morgan@example.com",
    billingAddress: "1 Main St",
    title: "Service upgrade",
    amount: "20000",
    openBalance: "5000",
    payments: [{ id: "p1", amount: 15000, date: "2026-02-01", method: "Zelle" }],
  },
  {
    id: "j2",
    invoiceNo: "231600",
    invoiceDate: "2026-03-15",
    customer: "Morgan Cash Inc",
    amount: "3000",
    openBalance: "3000",
    title: "Panel work",
    paid: false,
  },
  {
    id: "j3",
    invoiceNo: "230100",
    invoiceDate: "2025-06-01",
    customer: "Morgan Cash Inc",
    amount: "1000",
    openBalance: "0",
    paid: true,
    title: "Old paid invoice",
  },
  {
    id: "est1",
    estimateNo: "E-9",
    amount: "99999",
    title: "Should not count",
  },
];

describe("statementDoc", () => {
  it("lists only invoices, chronological", () => {
    const items = listStatementItems(jobs);
    expect(items.map((r) => r.invoiceNo)).toEqual(["230100", "231595", "231600"]);
    expect(items.every((r) => r.invoiceNo)).toBe(true);
  });

  it("open_items defaults to open balances only", () => {
    const items = listStatementItems(jobs);
    const ids = defaultSelectedIds(items, "open_items");
    const selected = items.filter((r) => ids.includes(r.id));
    expect(selected.every((r) => r.isOpen)).toBe(true);
    expect(selected.length).toBe(2);
  });

  it("buildStatementModel open_items totals balance due", () => {
    const m = buildStatementModel({ jobs, type: "open_items", customerName: "Morgan Cash Inc" });
    expect(m.type).toBe("open_items");
    expect(m.rows.length).toBe(2);
    expect(m.totalDue).toBeCloseTo(8000, 0);
    expect(m.customerName).toBe("Morgan Cash Inc");
  });

  it("respects selectedIds for selectable content", () => {
    const items = listStatementItems(jobs);
    const only = [items[0].id]; // paid one
    const m = buildStatementModel({ jobs, type: "activity", selectedIds: only });
    // Exactly one invoice is selected (selection filtering intact).
    expect(m.invoiceRows).toHaveLength(1);
    const invRows = m.rows.filter((r) => r.kind === "invoice");
    expect(invRows).toHaveLength(1);
    expect(invRows[0].invoiceNo).toBe("230100");
    // A fully-paid invoice with no itemized ledger now surfaces its
    // openBalance-implied "payment on file" so the statement shows payments.
    const payRows = m.rows.filter((r) => r.kind === "payment");
    expect(payRows).toHaveLength(1);
    expect(payRows[0].description).toMatch(/on file/i);
    expect(m.rows[m.rows.length - 1].runningBalance).toBeCloseTo(0, 0);
  });

  it("balance_forward carries prior balance before dateFrom", () => {
    const m = buildStatementModel({
      jobs,
      type: "balance_forward",
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
      selectedIds: listStatementItems(jobs)
        .filter((r) => r.dateIso >= "2026-01-01")
        .map((r) => r.id),
    });
    expect(m.priorBalance).toBeCloseTo(0, 0); // 230100 is paid
    expect(m.rows.length).toBeGreaterThanOrEqual(1);
  });

  it("has three statement types", () => {
    expect(STATEMENT_TYPES.map((t) => t.id)).toEqual([
      "open_items",
      "activity",
      "balance_forward",
    ]);
  });

  it("filename is statement-safe", () => {
    const m = buildStatementModel({ jobs, customerName: "Morgan Cash Inc" });
    expect(statementFilename(m)).toMatch(/^Statement-Morgan-Cash-Inc-/);
    expect(statementFilename(m)).toMatch(/\.pdf$/);
  });

  /** Seewald-style progress invoice — richer desc, progress %, payment ledger. */
  const seewald = {
    id: "qbo-231595",
    invoiceNo: "231595",
    invoiceDate: "2024-11-20",
    customer: "Shneor Seewald",
    businessName: "Shneor Seewald",
    title: "Installation of the electrical wiring in the house including sub-panels.\n\nPrice Includes:",
    amount: 32700,
    openBalance: 16700,
    invoiceProgressPct: 76.4,
    invoiceLines: [
      {
        description:
          "Installation of the electrical wiring in the house including sub-panels and low-voltage LED work.\n\nProgress billing: 75% of $40,000 = $30,000.",
        qty: 0.75,
        rate: 40000,
        amount: 30000,
        progressBilling: true,
      },
      {
        description: "Change Order #01 - First floor lighting: Installed 45 lights.",
        qty: 1,
        rate: 2700,
        amount: 2700,
      },
    ],
    payments: [
      { id: "p1", amount: 5000, date: "2024-12-05", method: "ACH", ref: "Morgan Cash" },
      { id: "p2", amount: 5000, date: "2026-07-18", method: "Zelle", ref: "JPM99cpprhp9" },
      { id: "p3", amount: 5000, date: "2026-07-24", method: "Zelle", ref: "JPM99cqgpzj7" },
      { id: "p4", amount: 1000, date: "2026-07-26", method: "Zelle", ref: "JPM99cqnaprn" },
    ],
  };

  it("uses invoice-line description + progress + CO (not choppy title)", () => {
    const items = listStatementItems([seewald]);
    expect(items).toHaveLength(1);
    expect(items[0].description).toMatch(/Installation of the electrical wiring/i);
    expect(items[0].description).not.toMatch(/Price Includes/i);
    expect(items[0].description).toMatch(/Change Order #01/i);
    expect(items[0].progressLabel).toMatch(/Progress 75%/);
  });

  it("activity expands payment transaction history as ledger rows", () => {
    const m = buildStatementModel({
      jobs: [seewald],
      type: "activity",
      customerName: "Shneor Seewald",
    });
    expect(m.paymentLines.length).toBe(4);
    const payRows = m.rows.filter((r) => r.kind === "payment");
    const invRows = m.rows.filter((r) => r.kind === "invoice");
    expect(invRows).toHaveLength(1);
    expect(payRows).toHaveLength(4);
    expect(payRows.some((r) => /Zelle.*JPM99cqnaprn/i.test(r.description))).toBe(true);
    // Running balance: 32700 - 16000 = 16700
    expect(m.rows[m.rows.length - 1].runningBalance).toBeCloseTo(16700, 0);
    expect(m.totalDue).toBeCloseTo(16700, 0);
    expect(m.totalPaid).toBeCloseTo(16000, 0);
  });

  it("open_items still invoice-centric but exposes paymentLines", () => {
    const m = buildStatementModel({ jobs: [seewald], type: "open_items" });
    expect(m.rows).toHaveLength(1);
    expect(m.rows[0].kind).toBeUndefined();
    expect(m.paymentLines.length).toBe(4);
    expect(m.totalDue).toBeCloseTo(16700, 0);
  });

  /**
   * Regression: QBO-synced / imported invoice where the paid amount is known
   * via openBalance (amountPaid = total - open) but the itemized payments[]
   * ledger is empty. Previously the statement showed charges + balance due but
   * NO payments applied, and activity's running balance treated the whole
   * invoice as unpaid. A synthetic "payment on file" line must appear.
   */
  const qboNoLedger = {
    id: "qbo-231595",
    invoiceNo: "231595",
    invoiceDate: "2026-02-17",
    customer: "Morgan Cash Inc",
    businessName: "Morgan Cash Inc",
    amount: "10200",
    openBalance: "6000",
    paid: false,
    status: { Paid: { d: "2026-03-01" } },
    // no payments[] ledger
  };

  it("synthesizes a payment-on-file line for partial pay with no ledger (all types)", () => {
    for (const type of ["open_items", "activity", "balance_forward"]) {
      const m = buildStatementModel({
        jobs: [qboNoLedger],
        type,
        customerName: "Morgan Cash Inc",
        ...(type !== "open_items" ? { dateFrom: "2026-01-01", dateTo: "2026-12-31" } : {}),
      });
      expect(m.paymentLines.length).toBe(1);
      expect(m.paymentLines[0].amount).toBeCloseTo(4200, 0);
      expect(m.paymentLines[0].synthetic).toBe(true);
      expect(m.totalPaid).toBeCloseTo(4200, 0);
      // Opening charge - payment applied = balance due, on every type.
      expect(m.totalDue).toBeCloseTo(6000, 0);
    }
  });

  it("no-ledger partial pay renders a payment line in the PDF", async () => {
    const m = buildStatementModel({ jobs: [qboNoLedger], type: "open_items" });
    const blob = buildQbStatementPdf(m);
    const text = new TextDecoder("latin1").decode(new Uint8Array(await blob.arrayBuffer()));
    const strings = [...text.matchAll(/\(([^)\\]*(?:\\.[^)\\]*)*)\)\s*Tj/g)].map((mm) =>
      mm[1].replace(/\\(.)/g, "$1")
    );
    const joined = strings.join(" | ");
    expect(joined).toMatch(/Payment received \(on file\)/);
    expect(joined).toContain("$4,200.00");
  });
});

describe("statementPdf", () => {
  it("builds a PDF blob with STATEMENT bytes", async () => {
    const m = buildStatementModel({ jobs, type: "open_items" });
    const blob = buildQbStatementPdf(m);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe("application/pdf");
    expect(blob.size).toBeGreaterThan(500);
    const buf = new Uint8Array(await blob.arrayBuffer());
    const head = String.fromCharCode(...buf.slice(0, 8));
    expect(head.startsWith("%PDF")).toBe(true);
    // Statement title appears in stream
    const text = new TextDecoder("latin1").decode(buf);
    expect(text).toContain("STATEMENT");
  });

  it("embeds link annotations when pay rows present", async () => {
    const m = buildStatementModel({
      jobs,
      type: "open_items",
      includePayLinks: true,
    });
    // Force a pay url on rows for annotation count (buildPayLandingUrl may yield empty in test)
    m.payRows = (m.invoiceRows || m.rows)
      .filter((r) => r.isOpen)
      .map((r) => ({ inv: r.invoiceNo, amount: r.balance, url: "https://leelectrical.us/pay/test-" + r.invoiceNo }));
    const blob = buildQbStatementPdf(m);
    const text = new TextDecoder("latin1").decode(new Uint8Array(await blob.arrayBuffer()));
    expect(text).toContain("/Subtype /Link");
    expect(text).toContain("leelectrical.us/pay/test-");
  });

  it("activity PDF includes payment history text", async () => {
    const seewaldJob = {
      id: "qbo-231595",
      invoiceNo: "231595",
      invoiceDate: "2024-11-20",
      customer: "Shneor Seewald",
      amount: 32700,
      openBalance: 16700,
      title: "Install",
      invoiceLines: [
        {
          description: "Installation of the electrical wiring in the house including sub-panels.",
          qty: 0.75,
          rate: 40000,
          amount: 30000,
          progressBilling: true,
        },
      ],
      payments: [{ id: "p1", amount: 5000, date: "2026-07-18", method: "Zelle", ref: "JPM99cpprhp9" }],
    };
    const m = buildStatementModel({ jobs: [seewaldJob], type: "activity" });
    const blob = buildQbStatementPdf(m);
    const text = new TextDecoder("latin1").decode(new Uint8Array(await blob.arrayBuffer()));
    expect(text).toContain("Payment");
    expect(text).toContain("Zelle");
    expect(text).toContain("Progress 75%");
  });

  it("Dayan-style: no three-dot ellipsis, no Payment ? junk, full wrap", async () => {
    const dayan = {
      id: "qbo-251798",
      invoiceNo: "251798",
      invoiceDate: "2026-02-17",
      customer: "Itzchak Dayan",
      amount: 10200,
      openBalance: 6000,
      invoiceLines: [
        {
          description:
            "Installation of 3 New residential 100A meters service upgrade with panel and conduit…",
          qty: 1,
          rate: 10200,
          amount: 10200,
        },
      ],
      payments: [
        { amount: 1000, date: "2026-02-17", method: "Other" },
        { amount: 1000, date: "2026-03-10", method: "Other", ref: "JPM99c7ziuhu" },
      ],
    };
    const m = buildStatementModel({ jobs: [dayan], type: "activity", customerName: "Itzchak Dayan" });
    // Model labels are clean ASCII (no · which PDF would turn into ?)
    const payRows = m.rows.filter((r) => r.kind === "payment");
    expect(payRows.every((r) => /^Payment - /.test(r.description))).toBe(true);
    expect(payRows.every((r) => !/[·…]|\.\.\./.test(r.description))).toBe(true);
    expect(m.rows.find((r) => r.kind === "invoice")?.description).not.toMatch(/\.\.\.|…$/);

    const blob = buildQbStatementPdf(m);
    const text = new TextDecoder("latin1").decode(new Uint8Array(await blob.arrayBuffer()));
    const strings = [...text.matchAll(/\(([^)\\]*(?:\\.[^)\\]*)*)\)\s*Tj/g)].map((mm) =>
      mm[1].replace(/\\(.)/g, "$1")
    );
    const joined = strings.join(" | ");
    // No width-clip three-dots, no middle-dot → ?
    expect(strings.some((s) => /\.\.\.\s*$/.test(s))).toBe(false);
    expect(joined).not.toMatch(/Payment \?/);
    expect(joined).toContain("Payment - Other");
    expect(joined).toContain("JPM99c7ziuhu");
    // Long work line wraps across two PDF lines (no silent total loss of "conduit")
    expect(joined).toMatch(/Installation of 3 New residential/);
    expect(joined).toMatch(/conduit|panel|service upgrade/);
  });
});

describe("statement send confirm parity", () => {
  it("supports kind=statement with keep/once policy", () => {
    const job = {
      id: "j1",
      customer: "Morgan Cash Inc",
      email: "old@example.com",
      _statementModel: { totalDue: 8000, customerName: "Morgan Cash Inc" },
    };
    const m = buildSendDocConfirm({
      job,
      kind: "statement",
      email: "new@example.com",
      emailPolicy: EMAIL_POLICY_ONCE,
    });
    expect(m.kind).toBe("statement");
    expect(m.emailDiffers).toBe(true);
    expect(m.attachmentName).toMatch(/Statement/i);
    expect(m.subject).toMatch(/Statement/i);
    expect(canApproveSendConfirm(m)).toBe(true);

    const needPolicy = buildSendDocConfirm({
      job,
      kind: "statement",
      email: "new@example.com",
    });
    expect(needPolicy.emailDiffers).toBe(true);
    expect(canApproveSendConfirm(needPolicy)).toBe(false);

    const keep = buildSendDocConfirm({
      job,
      kind: "statement",
      email: "new@example.com",
      emailPolicy: EMAIL_POLICY_KEEP,
    });
    expect(canApproveSendConfirm(keep)).toBe(true);
    expect(docAttachmentName(job, "statement")).toMatch(/Statement/);
  });
});
