// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  DOC_SERIES_START,
  isLeInvoiceNo,
  maxDocNumberOnBoard,
  nextDocNumberFromJobs,
  numericDocCore,
  resolveDocNumberOnSave,
} from "../src/lib/nextDocNumber.js";

afterEach(() => {
  localStorage.clear();
});

describe("nextDocNumber", () => {
  it("parses pure, CO-style, and LE- numbers", () => {
    expect(numericDocCore("251841")).toBe(251841);
    expect(numericDocCore("251100-CO-01")).toBe(251100);
    expect(numericDocCore("LE-2700")).toBe(2700);
    expect(numericDocCore("LE-2701-CO-01")).toBe(2701);
    expect(numericDocCore("260700")).toBe(260700);
    expect(numericDocCore("E-12")).toBe(0);
    expect(numericDocCore("")).toBe(0);
    expect(isLeInvoiceNo("LE-2700")).toBe(true);
    expect(isLeInvoiceNo("260701")).toBe(false);
    expect(isLeInvoiceNo("251841")).toBe(false);
  });

  it("ignores 2019xx, 251xxx, and the old LE series when finding the high number", () => {
    const jobs = [
      { invoiceNo: "201989" },
      { invoiceNo: "251841" },
      { invoiceNo: "251100-CO-02" },
      { invoiceNo: "LE-2810" },
      { estimateNo: "201964" },
      { estimateNo: "900" },
    ];
    expect(maxDocNumberOnBoard(jobs, "invoice")).toBe(DOC_SERIES_START - 1);
    expect(maxDocNumberOnBoard(jobs, "estimate")).toBe(DOC_SERIES_START - 1);
    expect(maxDocNumberOnBoard([{ estimateNo: "260700" }], "invoice")).toBe(260700);
  });

  it("issues 260701 next for a new invoice and a new estimate", () => {
    const jobs = [{ estimateNo: "260700" }, { invoiceNo: "201989" }, { invoiceNo: "LE-2712" }];
    expect(nextDocNumberFromJobs(jobs, "invoice")).toBe("260701");
    expect(nextDocNumberFromJobs(jobs, "estimate")).toBe("260702");
    expect(nextDocNumberFromJobs([], "invoice")).toBe("260703");
  });

  it("does not reuse 260700 or a 2019 number stored on the device", () => {
    localStorage.setItem(
      "le-pro-doc-no-counter",
      JSON.stringify({ invoice: 251858, estimate: 201990 })
    );
    expect(nextDocNumberFromJobs([], "invoice")).toBe("260701");
    const stored = JSON.parse(localStorage.getItem("le-pro-doc-no-counter"));
    expect(stored.invoice).toBe(260701);
    expect(stored.estimate).toBe(260701);
    expect(stored.series).toBe(260701);
    expect(stored.invoice).toBeGreaterThan(260700);
    expect(String(stored.estimate)).not.toMatch(/^2019/);
  });

  it("ignores an LE-prefixed legacy number already on the board", () => {
    const jobs = [{ invoiceNo: "LE-251859" }, { invoiceNo: "LE-2703" }, { estimateNo: "201971" }];
    expect(maxDocNumberOnBoard(jobs, "invoice")).toBe(DOC_SERIES_START - 1);
    expect(nextDocNumberFromJobs(jobs, "estimate")).toBe("260701");
  });

  it("continues after the highest 2607xx number on the board", () => {
    const jobs = [{ invoiceNo: "260710" }, { estimateNo: "251999" }, { invoiceNo: "201989" }];
    expect(nextDocNumberFromJobs(jobs, "invoice")).toBe("260711");
    expect(nextDocNumberFromJobs(jobs, "estimate")).toBe("260712");
  });

  it("never issues 260700 or lower, even if the board is lower", () => {
    expect(nextDocNumberFromJobs([{ invoiceNo: "LE-2703" }, { estimateNo: "900" }], "invoice")).toBe(
      "260701"
    );
  });

  it("resolve keeps a number already on the job and refuses an old preferred number", () => {
    expect(
      resolveDocNumberOnSave({ kind: "invoice", existing: "260700", preferred: "201990", jobs: [] })
    ).toBe("260700");
    localStorage.clear();
    expect(
      resolveDocNumberOnSave({ kind: "estimate", existing: "", preferred: "201990", jobs: [] })
    ).toBe("260701");
    localStorage.clear();
    expect(
      resolveDocNumberOnSave({ kind: "invoice", existing: "", preferred: "100-CO-01", jobs: [] })
    ).toBe("260701");
    localStorage.clear();
    expect(
      resolveDocNumberOnSave({
        kind: "invoice",
        existing: "",
        preferred: "260702-CO-01",
        jobs: [],
      })
    ).toBe("260702-CO-01");
    localStorage.clear();
    expect(resolveDocNumberOnSave({ kind: "estimate", existing: "", preferred: "", jobs: [] })).toBe(
      "260701"
    );
  });
});
