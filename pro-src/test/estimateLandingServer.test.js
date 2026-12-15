import { describe, expect, it } from "vitest";
import {
  STATE_KEY,
  buildDepositJobFromPayload,
  createInvoicePayloadFromJob,
  depositInvoiceJobId,
  depositInvoiceNo,
  isEstimatePayload,
  overlayDepositInvoicePatch,
  overlayEstimateAcceptedPatch,
  progressBillLines,
} from "../../netlify/functions/lib/estimateLanding.mjs";

const payload = {
  k: "e",
  j: "local-1",
  i: "25499",
  en: "25499",
  a: 1000,
  c: "Test",
  e: "t@x.com",
  lines: [{ itemName: "Work", description: "Work", qty: 2, unitPrice: 500 }],
  dp: 50,
};

describe("estimateLanding server helpers", () => {
  it("detects estimate payload", () => {
    expect(isEstimatePayload(payload)).toBe(true);
    expect(isEstimatePayload({ k: "i", i: "1" })).toBe(false);
  });

  it("builds deposit invoice number from estimate", () => {
    expect(depositInvoiceNo("25499")).toBe("D-25499");
  });

  it("scales qty for 50% deposit", () => {
    const lines = progressBillLines(payload.lines, 50);
    expect(lines[0].qty).toBe(1);
    expect(lines[0].unitPrice).toBe(500);
    expect(lines[0].amount).toBe(500);
  });

  it("builds deposit job + QBO create payload", () => {
    const job = buildDepositJobFromPayload(payload, { depositPct: 50 });
    expect(job.invoiceNo).toBe("D-25499");
    expect(job.amount).toBe(500);
    const cmd = createInvoicePayloadFromJob(job, { progressPct: 50 });
    expect(cmd.source).toBe("estimate");
    expect(cmd.estimateNo).toBe("25499");
    expect(cmd.progressBilling).toBe(true);
    expect(cmd.lines[0].qty).toBe(1);
  });

  it("writes overlay to ov-v1 — the key LE Pro actually reads", () => {
    expect(STATE_KEY).toBe("ov-v1");
  });

  it("makes a sibling local-dep invoice job and leaves the estimate as an estimate", () => {
    const job = buildDepositJobFromPayload(payload, { depositPct: 50, invoiceNo: "D-201987" });
    expect(depositInvoiceJobId("201987")).toBe("local-dep-201987");
    const inv = overlayDepositInvoicePatch(job, { originalJobId: "local-1" });
    expect(inv._new).toBe(true);
    expect(inv.invoiceNo).toBe("D-201987");
    expect(inv.estimateNo).toBe("25499");
    expect(inv.linkedEstimateJobId).toBe("local-1");
    expect(inv.paid).toBe(false);
    expect(inv.status.Invoiced.s).toBe("done");
    const est = overlayEstimateAcceptedPatch({
      invoiceNo: "D-201987",
      invoiceJobId: "local-dep-201987",
    });
    expect(est.linkedInvoiceNo).toBe("D-201987");
    expect(est.linkedInvoiceJobId).toBe("local-dep-201987");
    expect(est.invoiceNo).toBeUndefined();
    expect(est.status.Accepted.s).toBe("done");
  });
});
