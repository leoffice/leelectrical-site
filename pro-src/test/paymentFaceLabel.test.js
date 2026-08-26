import { describe, expect, it } from "vitest";
import {
  fmtAmountDue,
  isDepositDrawSettled,
  paymentFaceLabel,
  unbilledContractAmount,
} from "../src/lib/customers.js";

describe("paymentFaceLabel / deposit draw settled", () => {
  it("50% progress with cleared A/R → Deposit paid in full + unbilled remainder", () => {
    const job = {
      id: "j-dep",
      invoiceNo: "250001",
      amount: 3750,
      openBalance: 0,
      paid: true,
      invoiceProgressBilling: true,
      invoiceProgressPct: 50,
      contractAmount: 7500,
      payments: [{ id: "p1", amount: 3750, method: "Zelle", date: "2026-08-01" }],
    };
    expect(isDepositDrawSettled(job)).toBe(true);
    expect(paymentFaceLabel(job)).toBe("Deposit paid in full");
    expect(unbilledContractAmount(job)).toBe(3750);
    expect(fmtAmountDue(job)).toBe("Deposit paid");
  });

  it("50% draw with qty 1 + half amount (no progress flags) → Deposit paid in full", () => {
    const job = {
      id: "j-251885",
      invoiceNo: "251885",
      amount: 6000,
      openBalance: 0,
      paid: true,
      invoiceLines: [
        {
          description: "Electrical Service Upgrade",
          qty: 1,
          unitPrice: 12000,
          amount: 6000,
          rate: 12000,
        },
      ],
      payments: [{ id: "p1", amount: 6000, method: "Zelle", date: "2026-08-26" }],
    };
    expect(isDepositDrawSettled(job)).toBe(true);
    expect(paymentFaceLabel(job)).toBe("Deposit paid in full");
    expect(unbilledContractAmount(job)).toBe(6000);
    expect(fmtAmountDue(job)).toBe("Deposit paid");
  });

  it("full non-progress invoice paid → Paid in full", () => {
    const job = {
      id: "j-full",
      invoiceNo: "250002",
      amount: 2400,
      openBalance: 0,
      paid: true,
      payments: [{ id: "p1", amount: 2400, method: "Check", date: "2026-08-01" }],
    };
    expect(isDepositDrawSettled(job)).toBe(false);
    expect(paymentFaceLabel(job)).toBe("Paid in full");
    expect(unbilledContractAmount(job)).toBe(0);
    expect(fmtAmountDue(job)).toBe("Paid");
  });

  it("progress draw with open balance is not deposit settled", () => {
    const job = {
      id: "j-open",
      invoiceNo: "250003",
      amount: 3750,
      openBalance: 1000,
      paid: false,
      invoiceProgressBilling: true,
      invoiceProgressPct: 50,
      contractAmount: 7500,
      payments: [{ id: "p1", amount: 2750, method: "Zelle", date: "2026-08-01" }],
    };
    expect(isDepositDrawSettled(job)).toBe(false);
    expect(paymentFaceLabel(job)).toBe(null);
    expect(unbilledContractAmount(job)).toBe(3750);
    expect(fmtAmountDue(job)).toMatch(/1,?000/);
  });
});
