import { describe, expect, it, vi } from "vitest";
import {
  buildInvoicePdf,
  buildInvoicePdfFromJob,
  canGenerateLocalInvoice,
  company,
  fmtBalance,
  fmtInvoiceDate,
  fmtMoney,
  mapJobToInvoicePdfData,
} from "../src/lib/invoicePdf.js";

describe("invoicePdf field mapping", () => {
  const job = {
    id: "J-1",
    customer: "Peretz Chein",
    billingAddress: "1370 Carroll St, Brooklyn, NY 11213",
    serviceAddress: "1370 Carroll St, Brooklyn, NY 11213",
    invoiceNo: "251841",
    amount: "$2,300",
    invoiceLines: [
      {
        itemName: "Panel upgrade",
        description: "Main panel upgrade: remove existing panel, install new hardware",
        qty: 1,
        unitPrice: 2300,
        serviceDate: "2026-06-30",
      },
    ],
    paid: true,
    openBalance: 0,
  };

  it("mapJobToInvoicePdfData maps invoice header, lines, and totals", () => {
    const d = mapJobToInvoicePdfData({ ...job, invoiceDate: "2026-06-30" });
    expect(d.invoiceNo).toBe("251841");
    expect(d.invoiceDate).toBe("06/30/2026");
    expect(d.billTo.name).toBe("Peretz Chein");
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0].amount).toBe(2300);
    expect(d.total).toBe(2300);
    expect(d.paid).toBe(2300);
    expect(d.balanceDue).toBe(0);
    expect(d.serviceAddress).toBe("1370 Carroll St, Brooklyn, NY 11213");
  });

  it("existing invoice keeps stored date (never invents today)", () => {
    const d = mapJobToInvoicePdfData({
      ...job,
      invoiceNo: "231409",
      invoiceDate: "2023-11-27",
      paid: false,
      openBalance: 2200,
    });
    expect(d.invoiceDate).toBe("11/27/2023");
  });

  it("existing invoice uses status.Invoiced.d when invoiceDate missing", () => {
    const d = mapJobToInvoicePdfData({
      ...job,
      invoiceNo: "231409",
      invoiceDate: "",
      status: { Invoiced: { s: "done", d: "2023-11-27" } },
      paid: false,
      openBalance: 2200,
    });
    expect(d.invoiceDate).toBe("11/27/2023");
  });

  it("shows service address when different from bill-to", () => {
    const d = mapJobToInvoicePdfData({
      ...job,
      billingAddress: "405 Lefferts Ave, Brooklyn, NY 11225",
      serviceAddress: "479A East New York Ave, Brooklyn, NY 11225",
    });
    expect(d.serviceAddress).toContain("479A East New York");
  });

  it("appends apartment to service address", () => {
    const d = mapJobToInvoicePdfData({
      ...job,
      billingAddress: "405 Lefferts Ave, Brooklyn, NY 11225",
      serviceAddress: "479A East New York Ave, Brooklyn, NY 11225",
      apartment: "2A",
    });
    expect(d.serviceAddress).toMatch(/Apt\s*2A/i);
  });

  it("labels change-order invoice numbers as short CO-## (no full words)", () => {
    const d = mapJobToInvoicePdfData({ ...job, changeOrder: true, invoiceNo: "251100-CO-1" });
    expect(d.invoiceNo).toBe("251100-CO-01");
    expect(d.invoiceNo).not.toMatch(/Change Order/i);
  });

  it("prints description only — product/service name stays off the PDF", () => {
    const d = mapJobToInvoicePdfData(job);
    expect(d.lines[0].description).toBe(
      "Main panel upgrade: remove existing panel, install new hardware"
    );
    expect(d.lines[0].description).not.toMatch(/^Panel upgrade/);
  });

  it("preserves multi-line description newlines for print", () => {
    const d = mapJobToInvoicePdfData({
      ...job,
      invoiceLines: [
        {
          itemName: "Service call",
          description: "Line one\nLine two",
          qty: 1,
          unitPrice: 180,
        },
      ],
    });
    expect(d.lines[0].description).toBe("Line one\nLine two");
  });

  it("never prints product/service name when description is empty", () => {
    const d = mapJobToInvoicePdfData({
      ...job,
      invoiceLines: [{ itemName: "Permit fee", description: "", qty: 1, unitPrice: 150 }],
    });
    expect(d.lines[0].description).toBe("");
    expect(d.lines[0].description).not.toMatch(/Permit fee/);
  });

  it("keeps blank gaps and converts bullet dots for professional layout", () => {
    const d = mapJobToInvoicePdfData({
      ...job,
      invoiceLines: [
        {
          itemName: "Installation:Installation",
          description: "Scope:\n\n• Step one\n• Step two\n\nNotes below.",
          qty: 1,
          unitPrice: 100,
        },
      ],
    });
    expect(d.lines[0].description).toContain("\n\n");
    expect(d.lines[0].description).toContain("- Step one");
    expect(d.lines[0].description).not.toMatch(/Installation:Installation/);
  });

  it("canGenerateLocalInvoice allows drafts without invoice number when lines exist", () => {
    expect(canGenerateLocalInvoice(job)).toBe(true);
    expect(canGenerateLocalInvoice({ ...job, invoiceNo: "" })).toBe(true);
    expect(canGenerateLocalInvoice({ ...job, amount: "", invoiceLines: [] })).toBe(false);
  });

  it("fmt helpers match QBO style", () => {
    expect(fmtInvoiceDate("2026-06-30")).toBe("06/30/2026");
    expect(fmtMoney(2300)).toBe("2,300.00");
    expect(fmtBalance(0)).toBe("$0.00");
  });
});

describe("invoicePdf generation", () => {
  it("buildInvoicePdf returns a valid PDF blob with company + invoice markers", async () => {
    const blob = buildInvoicePdf({
      invoiceNo: "251841",
      invoiceDate: "06/30/2026",
      dueDate: "07/01/2026",
      billTo: { name: "Peretz Chein", address: "1370 Carroll St" },
      serviceAddress: "",
      lines: [{ description: "Panel upgrade", rate: 2300, qty: 1, amount: 2300 }],
      subtotal: 2300,
      tax: 0,
      discount: 0,
      total: 2300,
      paid: 2300,
      balanceDue: 0,
    });
    expect(blob.type).toBe("application/pdf");
    const text = await blob.text();
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain(company().name);
    expect(text).toContain(company().license || "Lic #11212");
    expect(company().name).not.toMatch(/Lic/);
    expect(text).toContain("251841");
    expect(text).toContain("INVOICE");
    expect(text).toContain("BILL TO");
    expect(text).toContain("SUBTOTAL");
    expect(text).toContain("BALANCE DUE");
    expect(text).toContain("Online Payment");
    expect(text).toContain("Zelle");
  });

  it("buildInvoicePdfFromJob wraps job mapping", async () => {
    const blob = await buildInvoicePdfFromJob({
      customer: "Test Customer",
      invoiceNo: "999",
      amount: "$500",
      invoiceLines: [{ description: "Service call", qty: 1, unitPrice: 500 }],
    });
    const text = await blob.text();
    expect(text).toContain("Test Customer");
    expect(text).toContain("999");
  });

  it("Mendel Drizin View uses the designed green invoice, not the plain fallback", async () => {
    const blob = await buildInvoicePdfFromJob({
      customer: "Mendel drizin",
      billingAddress: "447 crown st, brooklyn, ny, 11225",
      serviceAddress: "481 Crown St, brooklyn, NY 11225",
      apartment: "B3",
      invoiceNo: "LE-2724",
      invoiceDate: "2026-09-16",
      dueDate: "2026-09-17",
      amount: "$225",
      paid: true,
      openBalance: 0,
      invoiceLines: [
        {
          description:
            "Electrical services:.\n- Troubleshooting.\n- repair of electrical issue.\n\nPrice includes travel time to the service address, up to 45 minutes of service, plus the cost of materials.\nWork performed in accordance with NEC and applicable local code requirements.",
          qty: 1,
          unitPrice: 225,
        },
      ],
    });
    const text = await blob.text();
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("LE-2724");
    expect(text).toContain("Mendel drizin");
    expect(text).toContain("ImLogo");
    expect(text).toContain("DESCRIPTION");
    // Designed clone paints INVOICE / DESCRIPTION in #066a34.
    expect(text).toContain("0.023529411764705882 0.41568627450980394 0.20392156862745098 rg");
    expect(text).toContain("/F2 16 Tf");
    // Plain fallback titles INVOICE in black 20pt; designed uses 16pt green.
    expect(text).not.toMatch(/0 0 0 rg\nBT \/F2 20 Tf 1 0 0 1 [^\n]+ Tm \(INVOICE\)/);
  });
});