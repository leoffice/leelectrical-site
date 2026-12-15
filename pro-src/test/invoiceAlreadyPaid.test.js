import { describe, expect, it } from "vitest";
import { invoiceAlreadyPaid } from "../../netlify/functions/sola-shared.mjs";

describe("invoiceAlreadyPaid", () => {
  it("blocks a second charge when paid is true", () => {
    expect(invoiceAlreadyPaid({ paid: true, invoiceNo: "LE-2722", amount: 365 })).toBe(true);
  });

  it("blocks when openBalance is zero", () => {
    expect(invoiceAlreadyPaid({ paid: false, openBalance: 0, amount: 365 })).toBe(true);
  });

  it("blocks when permitRenew.paid is true", () => {
    expect(
      invoiceAlreadyPaid({
        paid: false,
        openBalance: 365,
        permitRenew: { paid: true, permitNo: "B01029620-S1-EL" },
      })
    ).toBe(true);
  });

  it("blocks when payments already cover the invoice", () => {
    expect(
      invoiceAlreadyPaid({
        paid: false,
        openBalance: 365,
        amount: 365,
        payments: [{ amount: 365, ref: "11050717105" }],
      })
    ).toBe(true);
  });

  it("allows a charge on an unpaid invoice", () => {
    expect(invoiceAlreadyPaid({ paid: false, openBalance: 365, amount: 365 })).toBe(false);
    expect(invoiceAlreadyPaid(null)).toBe(false);
  });
});
