// End-to-end check of the ACTUAL email docEmail.mjs composes and hands to
// Resend — not the template in isolation. This is what lands in the inbox.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// In-memory paylinks store so mintShortPayLink behaves as it does in prod.
const written = new Map();
vi.mock("../../netlify/functions/lib/storage/index.mjs", () => ({
  getStore: () => ({
    set: async (k, v) => void written.set(k, v),
    get: async (k) => written.get(k) || null,
  }),
  bindStorageEnv: () => {},
}));

const { sendDocEmail } = await import("../../netlify/functions/lib/docEmail.mjs");

// A minimal but valid PDF so the pdfB64 gate passes.
const PDF_B64 = Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64");

const JOB = {
  id: "qbo-231595",
  customer: "Shneor Seewald",
  email: "customer@example.com",
  invoiceNo: "231595",
  amount: "$16,000",
  address: "1445 President st",
  phone: "718-555-0100",
  items: [{ description: "Electrical service — labor and materials", qty: 1, rate: 16000 }],
  payments: [{ amount: "$1,000", method: "Check", date: "2026-07-01", ref: "1234" }],
};

let sent;

beforeEach(() => {
  written.clear();
  sent = null;
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.EMAIL_TEST_MODE = "false"; // exercise the real recipient path
  vi.stubGlobal("fetch", async (url, opts) => {
    sent = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => ({ id: "test-resend-id" }) };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_TEST_MODE;
});

async function compose() {
  const res = await sendDocEmail({
    job: JOB,
    kind: "invoice",
    to: "customer@example.com",
    includePaymentLink: true,
    pdfB64: PDF_B64,
    filename: "Invoice-231595.pdf",
  });
  return { res, payload: sent };
}

describe("composed invoice email", () => {
  it("sends successfully and captures a Resend payload", async () => {
    const { res, payload } = await compose();
    expect(res.ok).toBe(true);
    expect(payload).toBeTruthy();
    expect(payload.html).toBeTruthy();
  });

  it("splits multi-address To into a Resend array (not one comma string)", async () => {
    const res = await sendDocEmail({
      job: JOB,
      kind: "invoice",
      to: "Simonsaysb@gmail.com, Ccsmgtllc@gmail.com",
      includePaymentLink: true,
      pdfB64: PDF_B64,
      filename: "Invoice-231595.pdf",
    });
    expect(res.ok).toBe(true);
    expect(sent.to).toEqual(["Simonsaysb@gmail.com", "Ccsmgtllc@gmail.com"]);
    expect(sent.html).toBeTruthy();
  });

  it("HTML body contains NO raw Cardknox URL or query params", async () => {
    const { payload } = await compose();
    expect(payload.html).not.toContain("secure.cardknox.com");
    expect(payload.html).not.toContain("xBillLastName");
    expect(payload.html).not.toContain("sola-payment");
    expect(payload.html).not.toContain("%2F");
  });

  it("plain-text part contains NO raw Cardknox URL either", async () => {
    const { payload } = await compose();
    expect(payload.text).not.toContain("cardknox");
    expect(payload.text).not.toContain("xBillLastName");
  });

  it("renders exactly one View/Pay Invoice CTA, pointing at a short /pay/ link", async () => {
    const { payload } = await compose();
    expect((payload.html.match(/View\/Pay Invoice/g) || [])).toHaveLength(1);
    expect(payload.html).toMatch(/href="https:\/\/leelectrical\.us\/pay\/[0-9]{5,8}-[a-z0-9]{4}"/i);
  });

  it("registered the landing payload so the page can review + pay", async () => {
    await compose();
    const keys = [...written.keys()];
    expect(keys.some((k) => k.startsWith("pl-"))).toBe(true);
    const plKey = keys.find((k) => k.startsWith("pl-"));
    const rec = JSON.parse(written.get(plKey));
    expect(rec.payload.i).toBe("231595");
    expect(rec.payload.pay).toContain("cardknox"); // pay lives on the page
    expect(rec.payload.ps).toHaveLength(1); // payment history
  });

  it("stores the PDF so pay-page View invoice can open it", async () => {
    const { res } = await compose();
    expect(res.docKey).toBe("inv-231595");
    expect(written.has("inv-231595")).toBe(true);
    const buf = written.get("inv-231595");
    expect(Buffer.isBuffer(buf) || buf instanceof Uint8Array).toBe(true);
    expect(Buffer.from(buf).slice(0, 4).toString("latin1")).toBe("%PDF");
  });

  it("has no 'securely online' duplicate line", async () => {
    const { payload } = await compose();
    expect(payload.html.toLowerCase()).not.toContain("securely online");
    expect(payload.html.toLowerCase()).not.toContain("credit card payment link");
  });

  it("Bill-to is responsive (no 250px label, no mid-word break)", async () => {
    const { payload } = await compose();
    expect(payload.html).not.toContain("width:250px");
    expect(payload.html).not.toContain("word-break:break-word");
    expect(payload.html).toContain("@media only screen and (max-width:480px)");
    expect(payload.html).toContain("Shneor Seewald");
  });

  it("keeps the LE logo header and Powered by LE footer", async () => {
    const { payload } = await compose();
    expect(payload.html).toContain('src="cid:companylogo"');
    expect(payload.html).toContain("Powered by");
    expect(payload.attachments.some((a) => a.content_id === "companylogo")).toBe(true);
  });

  it("still attaches the invoice PDF", async () => {
    const { payload } = await compose();
    expect(payload.attachments.some((a) => a.filename === "Invoice-231595.pdf")).toBe(true);
  });

  it("BCCs office so Gmail can file a copy under the LE Pro tab", async () => {
    const { payload } = await compose();
    expect(payload.bcc).toEqual(["office@leelectrical.us"]);
  });

  it("does not BCC when the only recipient is already office", async () => {
    sent = null;
    await sendDocEmail({
      job: JOB,
      kind: "invoice",
      to: "office@leelectrical.us",
      includePaymentLink: false,
      pdfB64: PDF_B64,
      officeOnly: true,
    });
    expect(sent?.bcc).toBeUndefined();
  });
});

const EST_JOB = {
  id: "local-est-1",
  customer: "Mendy Lein",
  email: "customer@example.com",
  estimateNo: "25499",
  amount: "$5,500",
  address: "157 Remsen Ave",
  title: "Service upgrade",
  estimateLines: [
    { itemName: "Service", description: "100A upgrade", qty: 1, unitPrice: 2200 },
    { itemName: "Service", description: "200A upgrade", qty: 1, unitPrice: 3300 },
  ],
};

describe("composed estimate email", () => {
  it('uses "Review and Accept" CTA and a short /pay/ landing link', async () => {
    const res = await sendDocEmail({
      job: EST_JOB,
      kind: "estimate",
      to: "customer@example.com",
      pdfB64: PDF_B64,
      filename: "Estimate-25499.pdf",
    });
    expect(res.ok).toBe(true);
    expect(sent.html).toContain("Review and Accept");
    expect(sent.html).not.toContain("View Estimate");
    expect(sent.html).toMatch(/href="https:\/\/leelectrical\.us\/pay\/[0-9]{5,8}-[a-z0-9]{4}"/i);
    expect(sent.text).toMatch(/View and approve/i);
  });

  it("registers an estimate landing payload with lines for deposit", async () => {
    await sendDocEmail({
      job: EST_JOB,
      kind: "estimate",
      to: "customer@example.com",
      pdfB64: PDF_B64,
    });
    const plKey = [...written.keys()].find((k) => k.startsWith("pl-"));
    expect(plKey).toBeTruthy();
    const rec = JSON.parse(written.get(plKey));
    expect(rec.payload.k).toBe("e");
    expect(rec.payload.i).toBe("25499");
    expect(rec.payload.lines).toHaveLength(2);
    expect(rec.payload.dp).toBe(50);
    expect(rec.payload.pay).toBe("");
  });

  it("lists the breakdown once — Review and Accept, then billing, then descriptions", async () => {
    const dump =
      "Hi Mendy,\n\nYour estimate #25499 is ready.\n\nLine items:\n" +
      "- Service — $2,200.00\n- Service — $3,300.00\n" +
      "Each item is priced separately — not one combined job. Some items may be optional. Accept only the ones you want.\n\n" +
      "The PDF is attached.\n\nQuestions? Reply to this email or call us anytime.";
    await sendDocEmail({
      job: EST_JOB,
      kind: "estimate",
      to: "customer@example.com",
      pdfB64: PDF_B64,
      filename: "Estimate-25499.pdf",
      message: dump,
    });
    const html = sent.html;
    expect(html).not.toContain("LINE ITEMS");
    expect(html).toContain("Review and Accept");
    expect((html.match(/Review and Accept/g) || []).length).toBe(1);
    expect(html).toContain("100A upgrade");
    expect(html).toContain("200A upgrade");
    expect(html).toContain("1 X $");
    expect(html).not.toContain("Line items:");
    expect(html).toContain("Hi Mendy");
    expect(html).toContain("The PDF is attached");
    const descHits = (html.match(/100A upgrade/g) || []).length;
    expect(descHits).toBe(1);
    const reviewAt = html.indexOf("Review and Accept");
    const billAt = html.indexOf("Bill to");
    const descAt = html.indexOf("100A upgrade");
    expect(reviewAt).toBeGreaterThan(-1);
    expect(billAt).toBeGreaterThan(reviewAt);
    expect(descAt).toBeGreaterThan(billAt);
  });

  it("strips the Aaron test-email dump — one card, no 1 X $, no Line items list", async () => {
    const dump =
      "Hi Aaron,\n\nYour estimate #201988 is ready.\n\nLine items:\n" +
      "- Install a 40-amp EV charger circuit from the laundry-room subpanel: 10 feet in the wall, 15 feet of outdoor cable to the charger. Price does not include the charger. — $1,490.00\n" +
      "- Electrical permit filing, including filing fees and inspection appointments. — $1,830.00\n" +
      "- Assist with rebate program paperwork and application preparation. Final submission is the customer's responsibility. — $560.00\n" +
      "Each item is priced separately — not one combined job. Some items may be optional. Accept only the ones you want.\n\n" +
      "The PDF is attached.\n\nQuestions? Reply to this email or call us anytime.\n\nThank you,\nBLZ Electric\nleelectrical.us";
    const job = {
      id: "local-aaron-balken-249-windsor-20261007",
      customer: "Aaron Balken",
      email: "dabalk66@gmail.com",
      estimateNo: "201988",
      amount: "$3,880",
      address: "249 Windsor Way, Hillside, NJ 07205",
      estimateLines: [
        {
          description:
            "Install a 40-amp EV charger circuit from the laundry-room subpanel: 10 feet in the wall, 15 feet of outdoor cable to the charger. Price does not include the charger.",
          qty: 1,
          unitPrice: 1490,
          amount: 1490,
        },
        {
          description: "Electrical permit filing, including filing fees and inspection appointments.",
          qty: 1,
          unitPrice: 1830,
          amount: 1830,
        },
        {
          description:
            "Assist with rebate program paperwork and application preparation. Final submission is the customer's responsibility.",
          qty: 1,
          unitPrice: 560,
          amount: 560,
        },
        {
          description:
            "OPTIONAL, not included in the total. Additional cost to run the same 40-amp circuit from the main panel instead.",
          qty: 1,
          unitPrice: 850,
          amount: 0,
        },
        {
          description:
            "OPTIONAL, not included in the total. Service upgrade from 100 amp to 200 amp, including removing the old equipment, boosting the new equipment, and new grounding.",
          qty: 1,
          unitPrice: 3690,
          amount: 0,
        },
      ],
    };
    await sendDocEmail({
      job,
      kind: "estimate",
      to: "office@leelectrical.us",
      pdfB64: PDF_B64,
      filename: "Estimate-201988.pdf",
      message: dump,
    });
    const html = sent.html;
    expect(html).not.toContain("LINE ITEMS");
    expect(html).toContain("Review and Accept");
    expect(html).toContain("1 X $");
    expect(html).not.toContain("Line items:");
    expect((html.match(/laundry-room subpanel/g) || []).length).toBe(1);
    expect(html).toContain("Hi Aaron");
    expect(html).toContain("The PDF is attached");
    expect(html).toContain("$1,490.00");
    expect(html).toContain("$850.00");
    expect(html).toContain("$3,690.00");
    expect(html).not.toContain("$8,420.00");
    const billAt = html.indexOf("Bill to");
    const descAt = html.indexOf("laundry-room subpanel");
    expect(billAt).toBeGreaterThan(html.indexOf("Review and Accept"));
    expect(descAt).toBeGreaterThan(billAt);
  });

  it("strips estimate 201987 — one card, no 1 X $, no Line items list", async () => {
    const dump =
      "Hi Yakov Malka,\n\nYour estimate #201987 is ready.\n\nLine items:\n" +
      "- Lower existing single box with outlet and switch approximately one foot.: $350.00\n" +
      "- Install new outlet on existing line for dishwasher.: $280.00\n" +
      "- New dedicated circuit for kitchen counter from basement panel.: $850.00\n" +
      "- Clean up exposed wiring above range for hood; install in a proper box.: $80.00\n" +
      "Each item is priced separately — not one combined job. Some items may be optional. Accept only the ones you want.\n\n" +
      "The PDF is attached.\n\nQuestions? Reply to this email or call us anytime.\n\nThank you,\nBLZ Electric\nleelectrical.us";
    const job = {
      id: "local-1791392680421",
      customer: "Yakov Malka",
      personName: "Yakov Malka",
      email: "jhmalka@gmail.com",
      estimateNo: "201987",
      amount: "$1,560",
      address: "682 Montgomery Street, Brooklyn, NY 11213",
      estimateLines: [
        { description: "Lower existing single box with outlet and switch approximately one foot.", qty: 1, unitPrice: 350, amount: 350 },
        { description: "Install new outlet on existing line for dishwasher.", qty: 1, unitPrice: 280, amount: 280 },
        { description: "New dedicated circuit for kitchen counter from basement panel.", qty: 1, unitPrice: 850, amount: 850 },
        { description: "Clean up exposed wiring above range for hood; install in a proper box.", qty: 1, unitPrice: 80, amount: 80 },
      ],
    };
    await sendDocEmail({
      job,
      kind: "estimate",
      to: "jhmalka@gmail.com",
      pdfB64: PDF_B64,
      filename: "Estimate-201987.pdf",
      message: dump,
    });
    const html = sent.html;
    expect(html).not.toContain("LINE ITEMS");
    expect(html).toContain("Review and Accept");
    expect(html).toContain("1 X $");
    expect(html).not.toContain("Line items:");
    expect((html.match(/kitchen counter from basement panel/g) || []).length).toBe(1);
    expect(html).toContain("Hi Yakov");
    expect(html).toContain("The PDF is attached");
    expect((html.match(/Lower existing single box/g) || []).length).toBe(1);
    expect((html.match(/dishwasher/g) || []).length).toBe(1);
    expect(html).toContain("$1,560.00");
    const reviewAt = html.indexOf("Review and Accept");
    const billAt = html.indexOf("Bill to");
    const descAt = html.indexOf("Lower existing single box");
    expect(reviewAt).toBeGreaterThan(-1);
    expect(billAt).toBeGreaterThan(reviewAt);
    expect(descAt).toBeGreaterThan(billAt);
    expect((html.match(/\$350\.00/g) || []).length).toBeGreaterThanOrEqual(1);
    expect(html.slice(reviewAt, billAt)).not.toContain("Lower existing single box");
    expect(sent.text).not.toContain("Line items:");
  });

  it("omits the generated PDF when includePrimaryPdf is false", async () => {
    await sendDocEmail({
      job: EST_JOB,
      kind: "estimate",
      to: "customer@example.com",
      pdfB64: PDF_B64,
      filename: "Estimate-25499.pdf",
      includePrimaryPdf: false,
      extraAttachments: [{ filename: "Rebate.pdf", contentB64: PDF_B64 }],
    });
    const names = sent.attachments.map((a) => a.filename);
    expect(names).not.toContain("Estimate-25499.pdf");
    expect(names).toContain("Rebate.pdf");
  });

  it("stores the estimate PDF under est- key", async () => {
    const res = await sendDocEmail({
      job: EST_JOB,
      kind: "estimate",
      to: "customer@example.com",
      pdfB64: PDF_B64,
    });
    expect(res.docKey).toBe("est-25499");
    expect(written.has("est-25499")).toBe(true);
  });
});

