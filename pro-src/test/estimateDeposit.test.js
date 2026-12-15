import { describe, expect, it } from "vitest";
import {
  applyEstimateSendDeposit,
  depositBillLines,
  filingFeeReady,
  hasFilingFeeLine,
  isFilingFeeLine,
  isFullPayLine,
} from "../src/lib/estimateDeposit.js";
import { depositAmountFromPayload, formatDepositCta } from "../src/lib/estimateLanding.js";

const work = { itemName: "Service Upgrade", description: "Upgrade", qty: 1, unitPrice: 4000 };
const filing = {
  itemName: "Service Upgrade:Filing permit",
  description: "Filing fees — DOB permit, utility paperwork, and inspections.",
  qty: 1,
  unitPrice: 1800,
};

describe("estimate deposit line choice", () => {
  it("does not treat a scope note that mentions filing fees as the fee line", () => {
    expect(
      isFilingFeeLine({
        itemName: "Service Upgrade",
        description: "Price includes filing fees, inspection appointments, and paperwork.",
      })
    ).toBe(false);
    expect(isFilingFeeLine(filing)).toBe(true);
  });

  it("keeps a chosen filing fee at 100% when the deposit default is 50%", () => {
    const lines = applyEstimateSendDeposit([work, filing], { pcts: [50, 100] });
    expect(isFullPayLine(lines[1])).toBe(true);
    expect(isFullPayLine(lines[0])).toBe(false);
    const billed = depositBillLines(lines, 50);
    expect(billed[0].qty).toBe(0.5);
    expect(billed[0].amount).toBe(2000);
    expect(billed[1].qty).toBe(1);
    expect(billed[1].amount).toBe(1800);
    expect(billed[1].payFull).toBe(true);
  });

  it("adds a filing fee line when the estimate does not have one", () => {
    expect(hasFilingFeeLine([work])).toBe(false);
    expect(filingFeeReady({ mode: "100", amount: "" }, [work])).toBe(false);
    expect(filingFeeReady({ mode: "off", amount: "" }, [work])).toBe(true);
    const lines = applyEstimateSendDeposit([work], {
      pcts: [50],
      filingFee: { mode: "100", amount: "1800" },
    });
    expect(lines).toHaveLength(2);
    expect(isFilingFeeLine(lines[1])).toBe(true);
    expect(lines[1].unitPrice).toBe(1800);
    expect(isFullPayLine(lines[1])).toBe(true);
    const amt = depositAmountFromPayload({ lines, dp: 50, a: 5800 });
    expect(amt).toBe(2000 + 1800);
  });

  it("labels a mixed deposit without claiming every line is 50%", () => {
    const label = formatDepositCta(3800, 50, { mixed: true });
    expect(label).toMatch(/100%/);
    expect(label).not.toMatch(/50% Deposit/);
  });
});
