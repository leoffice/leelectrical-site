// @vitest-environment jsdom
import React, { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "@testing-library/jest-dom/vitest";
import PayLanding from "../src/views/PayLanding.jsx";
import { buildPayLandingPayload, encodePayLanding, payLandingAlreadyPaid } from "../src/lib/payLanding.js";

vi.mock("../src/components/SolaCardForm.jsx", () => ({
  default: function MockSolaCardForm({ onReadyChange }) {
    useEffect(() => {
      onReadyChange?.(true);
    }, [onReadyChange]);
    return <div data-testid="sola-card-form">Card form</div>;
  },
  tokenizeSolaCard: vi.fn(async () => ({ xCardNum: "tok", xCVV: "cvv", xExp: "12/28" })),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderPay(token) {
  return render(
    <MemoryRouter initialEntries={[`/pay/${token}`]}>
      <Routes>
        <Route path="/pay/:token" element={<PayLanding />} />
      </Routes>
    </MemoryRouter>
  );
}

async function waitForPayLoaded() {
  await waitFor(() => {
    expect(screen.queryByText("Loading your invoice…")).not.toBeInTheDocument();
  });
}

describe("PayLanding view", () => {
  it("shows invoice details, method tabs, card form, and Pay button", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).includes("sola-ifields-config")) {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              ifieldsKey: "test",
              achEnabled: true,
              achCustomerEnabled: true,
            }),
          };
        }
        return { ok: true, json: async () => ({}) };
      })
    );

    const token = encodePayLanding(
      buildPayLandingPayload({
        job: {
          customer: "Rae Klein",
          title: "Panel upgrade",
          amount: "$652",
          invoiceNo: "251839",
          email: "rae@x.com",
          phone: "555-9",
          serviceAddress: "55 Elm St, Brooklyn, NY 11201",
          billingAddress: "55 Elm St, Brooklyn, NY 11201",
        },
        cardknoxUrl: "https://secure.cardknox.com/blzelectric?xAmount=652&xinvoice=251839",
        linkAmount: "652",
        inv: "251839",
        siteSlug: "blzelectric",
      })
    );
    renderPay(token);
    await waitForPayLoaded();
    expect(screen.getByText("BLZ Electric")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: /Invoice.*251839/ })).toBeInTheDocument();
    // Billing that just mirrored the job site ships as contact info; the
    // street shows under Service address instead (Levi 2026-08-11, LE-2700).
    expect(screen.getByText("Billing address")).toBeInTheDocument();
    expect(screen.getByText("Service address")).toBeInTheDocument();
    expect(screen.getByText(/55 Elm St/)).toBeInTheDocument();
    expect(screen.getByText("Panel upgrade")).toBeInTheDocument();
    expect(screen.getByTestId("view-invoice")).toHaveTextContent("View invoice");
    expect(screen.getByText("Rae Klein")).toBeInTheDocument();
    expect(screen.getByTestId("pay-method-tabs")).toBeInTheDocument();
    // Customer ACH on → default ACH tab (compact form; photo collapsed until chosen)
    await waitFor(() => expect(screen.getByTestId("pay-by-ach")).toBeInTheDocument());
    expect(screen.getByTestId("pay-ach-form")).toBeInTheDocument();
    expect(screen.getByTestId("pay-ach-photo-expand")).toBeInTheDocument();
    expect(screen.getByTestId("pay-ach-process")).toBeInTheDocument();
    // Switch to card → fee + form
    await userEvent.setup().click(screen.getByTestId("pay-method-card"));
    expect(screen.getByTestId("sola-card-form")).toBeInTheDocument();
    expect(screen.getByText("Pay by card")).toBeInTheDocument();
    const cta = await waitFor(() => {
      const el = screen.getByTestId("pay-cta");
      expect(el).toHaveTextContent("Pay $674.82");
      return el;
    });
    expect(cta.tagName).toBe("BUTTON");
  });

  it("expands work description and can collapse it again", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true })));
    const user = userEvent.setup();
    const longWork =
      "Replace main panel and all branch circuits.\nPhase 2: install EV charger and conduit run.";
    const token = encodePayLanding(
      buildPayLandingPayload({
        job: {
          customer: "Work Expand Co",
          title: longWork,
          amount: "$1,200",
          invoiceNo: "251900",
          billingAddress: "10 Main St, Brooklyn, NY 11201",
          serviceAddress: "10 Main St, Brooklyn, NY 11201",
        },
        cardknoxUrl: "https://secure.cardknox.com/blzelectric?xAmount=1200&xinvoice=251900",
        linkAmount: "1200",
        inv: "251900",
        siteSlug: "blzelectric",
      })
    );
    renderPay(token);
    await waitForPayLoaded();
    const toggle = screen.getByTestId("work-desc-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("work-desc-body")).toHaveTextContent(/EV charger/);
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("tapping the work text itself expands and shows the invoice line items", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true })));
    const user = userEvent.setup();
    const token = encodePayLanding(
      buildPayLandingPayload({
        job: {
          customer: "Line Items Co",
          title: "Meter package",
          amount: "$4,600",
          openBalance: "$2,300",
          invoiceNo: "251901",
          billingAddress: "12 Oak St, Brooklyn, NY 11201",
          serviceAddress: "14 Oak St, Brooklyn, NY 11201",
          invoiceLines: [
            {
              itemName: "Service Upgrade:1 Meter",
              description: "Electrical services — 200A 3-phase meter package (50% progress)",
              qty: 0.5,
              unitPrice: 9200,
            },
          ],
        },
        cardknoxUrl: "https://secure.cardknox.com/blzelectric?xAmount=2300&xinvoice=251901",
        linkAmount: "2300",
        inv: "251901",
        siteSlug: "blzelectric",
      })
    );
    renderPay(token);
    await waitForPayLoaded();
    // The body itself is the tap target — not just the tiny Details button
    // (Levi 2026-08-12: tapping the details "did nothing").
    expect(screen.queryByTestId("work-line-items")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("work-desc-body"));
    const items = screen.getByTestId("work-line-items");
    expect(items).toHaveTextContent(/200A 3-phase meter package/);
    expect(items).toHaveTextContent(/0\.5 × \$9,200/);
    expect(items).toHaveTextContent(/\$4,600/);
    await user.click(screen.getByTestId("work-desc-body"));
    expect(screen.queryByTestId("work-line-items")).not.toBeInTheDocument();
  });

  it("card photo input offers camera OR library (no capture attribute)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
    const token = encodePayLanding(
      buildPayLandingPayload({
        job: {
          customer: "Photo Choice Co",
          title: "Service call",
          amount: "$500",
          invoiceNo: "251902",
          billingAddress: "1 Elm St, Brooklyn, NY 11201",
          serviceAddress: "2 Elm St, Brooklyn, NY 11201",
        },
        cardknoxUrl: "https://secure.cardknox.com/blzelectric?xAmount=500&xinvoice=251902",
        linkAmount: "500",
        inv: "251902",
        siteSlug: "blzelectric",
      })
    );
    renderPay(token);
    await waitForPayLoaded();
    const input = screen.getByTestId("pay-card-photo-input");
    expect(input).not.toHaveAttribute("capture");
    expect(input).toHaveAttribute("accept", "image/*");
  });

  it("expands paid-to-date to show payment history from the token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true })));
    const user = userEvent.setup();
    const token = encodePayLanding(
      buildPayLandingPayload({
        job: {
          customer: "Golan Chakov",
          amount: "$41,000",
          openBalance: 10000,
          invoiceNo: "231315",
          billingAddress: "405 Lefferts Ave, Brooklyn, NY 11225",
          serviceAddress: "405 Lefferts Ave, Brooklyn, NY 11225",
          payments: [
            { amount: "1000", method: "Check", date: "2026-01-10", ref: "1042" },
            { amount: "30000", method: "Wire", date: "2026-02-01", ref: "W-9" },
          ],
        },
        cardknoxUrl: "https://secure.cardknox.com/blzelectric?xAmount=10000&xinvoice=231315",
        linkAmount: "10000",
        inv: "231315",
        siteSlug: "blzelectric",
      })
    );
    renderPay(token);
    await waitForPayLoaded();
    const paidBtn = screen.getByRole("button", { name: /Paid to date.*31,000/ });
    await user.click(paidBtn);
    // Payment history lines (not the method tab labeled "Check")
    expect(screen.getByText(/Check · 2026-01-10/)).toBeInTheDocument();
    expect(screen.getByText(/Wire · 2026-02-01/)).toBeInTheDocument();
  });

  it("lets the customer edit paying-today amount", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    const user = userEvent.setup();
    const token = encodePayLanding(
      buildPayLandingPayload({
        job: {
          customer: "Ann",
          amount: "$500",
          invoiceNo: "9",
          billingAddress: "1 St, Brooklyn, NY 11201",
          serviceAddress: "1 St, Brooklyn, NY 11201",
        },
        cardknoxUrl: "https://secure.cardknox.com/blzelectric?xAmount=500&xinvoice=9",
        linkAmount: "500",
        inv: "9",
        siteSlug: "blzelectric",
      })
    );
    renderPay(token);
    await waitForPayLoaded();
    // ACH off → card tab is default (with 3.5% fee)
    await user.click(screen.getByTestId("edit-amount"));
    const input = screen.getByLabelText("Payment amount");
    await user.clear(input);
    await user.type(input, "250");
    await user.click(screen.getByText("Done"));
    expect(screen.getByTestId("pay-cta")).toHaveTextContent("Pay $258.75");
  });

  it("ACH tab has no processing fee on total charge", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).includes("sola-ifields-config")) {
          return {
            ok: true,
            json: async () => ({ ok: true, achCustomerEnabled: true, achEnabled: true }),
          };
        }
        return { ok: true, json: async () => ({}) };
      })
    );
    const user = userEvent.setup();
    const token = encodePayLanding(
      buildPayLandingPayload({
        job: {
          customer: "Ann",
          amount: "$500",
          invoiceNo: "9",
          billingAddress: "1 St, Brooklyn, NY 11201",
          serviceAddress: "1 St, Brooklyn, NY 11201",
        },
        cardknoxUrl: "https://secure.cardknox.com/blzelectric?xAmount=500&xinvoice=9",
        linkAmount: "500",
        inv: "9",
        siteSlug: "blzelectric",
      })
    );
    renderPay(token);
    await waitForPayLoaded();
    await waitFor(() => expect(screen.getByTestId("pay-method-ach")).toBeInTheDocument());
    await user.click(screen.getByTestId("pay-method-ach"));
    expect(screen.getByTestId("pay-by-ach")).toBeInTheDocument();
    // ACH has no processing fee — Total charge only shows when fee applies (Levi 2026-08-10)
    expect(screen.queryByText("Processing fee (3.5%)")).not.toBeInTheDocument();
    expect(screen.queryByText("Total charge")).not.toBeInTheDocument();
    expect(screen.getByText("Invoice total").parentElement).toHaveTextContent("$500");
  });

  it("one-payment renew shows invoice total only (no paid/paying rows)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).includes("sola-ifields-config")) {
          return {
            ok: true,
            json: async () => ({ ok: true, achCustomerEnabled: true, achEnabled: true }),
          };
        }
        return { ok: true, json: async () => ({}) };
      })
    );
    const token = encodePayLanding(
      buildPayLandingPayload({
        job: {
          customer: "Yosef Beshari",
          amount: "$365",
          invoiceNo: "LE-2701",
          serviceAddress: "40 Hampton Pl",
          billingAddress: "",
          permitRenew: { fullPayOnly: true, phase: "real" },
          fullPayOnly: true,
        },
        cardknoxUrl: "https://secure.cardknox.com/blzelectric?xAmount=365&xinvoice=LE-2701",
        linkAmount: "365",
        inv: "LE-2701",
        siteSlug: "blzelectric",
      })
    );
    renderPay(token);
    await waitForPayLoaded();
    expect(screen.getByText("Invoice total").parentElement).toHaveTextContent("$365");
    expect(screen.queryByText("Paid to date")).not.toBeInTheDocument();
    expect(screen.queryByText("Balance due")).not.toBeInTheDocument();
    expect(screen.queryByText("Paying today")).not.toBeInTheDocument();
    // ACH default → no processing fee row / total charge
    expect(screen.queryByText("Total charge")).not.toBeInTheDocument();
  });

  it("ACH process with empty bank opens photo vs manual popup", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).includes("sola-ifields-config")) {
          return {
            ok: true,
            json: async () => ({ ok: true, achCustomerEnabled: true, achEnabled: true }),
          };
        }
        return { ok: true, json: async () => ({}) };
      })
    );
    const user = userEvent.setup();
    const token = encodePayLanding(
      buildPayLandingPayload({
        job: {
          customer: "Ann",
          amount: "$500",
          invoiceNo: "9",
          billingAddress: "1 St, Brooklyn, NY 11201",
          serviceAddress: "1 St, Brooklyn, NY 11201",
        },
        cardknoxUrl: "https://secure.cardknox.com/blzelectric?xAmount=500&xinvoice=9",
        linkAmount: "500",
        inv: "9",
        siteSlug: "blzelectric",
      })
    );
    renderPay(token);
    await waitForPayLoaded();
    await waitFor(() => expect(screen.getByTestId("pay-ach-process")).toBeInTheDocument());
    await user.click(screen.getByTestId("pay-ach-process"));
    expect(screen.getByTestId("pay-ach-path-pick")).toBeInTheDocument();
    expect(screen.getByTestId("pay-ach-path-photo")).toHaveTextContent(/Take a picture of the check/i);
    expect(screen.getByTestId("pay-ach-path-manual")).toHaveTextContent(/don.t have a physical check/i);
    await user.click(screen.getByTestId("pay-ach-path-photo"));
    expect(screen.queryByTestId("pay-ach-path-pick")).not.toBeInTheDocument();
    // Photo path expands capture (Autofill only after a photo is attached)
    expect(screen.getByTestId("pay-ach-photo")).toBeInTheDocument();
  });

  it("shows invalid state for bad token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({ ok: false }) })));
    renderPay("bad-token");
    await waitFor(() => expect(screen.getByText("Link not valid")).toBeInTheDocument());
  });

  it("Android View invoice shows the invoice on the page, not a second window", async () => {
    vi.stubGlobal("navigator", {
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; SM-F946U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
      platform: "Linux armv8l",
      maxTouchPoints: 5,
    });
    const open = vi.fn();
    vi.stubGlobal("open", open);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({}) }))
    );
    const user = userEvent.setup();
    const token = encodePayLanding(
      buildPayLandingPayload({
        job: {
          id: "J-99",
          customer: "Yitzchok",
          amount: "$225",
          invoiceNo: "260721",
          billingAddress: "1 St, Brooklyn, NY 11201",
          serviceAddress: "1 St, Brooklyn, NY 11201",
          invoiceLines: [{ description: "Panel", qty: 1, unitPrice: 225 }],
        },
        cardknoxUrl: "https://secure.cardknox.com/lepaymentsdev?xAmount=225&xinvoice=260721",
        linkAmount: "225",
        inv: "260721",
        siteSlug: "lepaymentsdev",
      })
    );
    renderPay(token);
    await waitForPayLoaded();
    const btn = screen.getByTestId("view-invoice");
    expect(btn.tagName).toBe("BUTTON");
    expect(btn).not.toHaveAttribute("target");
    await user.click(btn);
    await waitFor(() => expect(screen.getByTestId("local-doc-viewer")).toBeInTheDocument());
    expect(screen.getByTestId("local-doc-viewer")).toHaveAttribute("data-inline-pdf", "html");
    expect(screen.getByTestId("doc-paper-preview")).toBeInTheDocument();
    expect(screen.queryByTestId("local-doc-open-native")).not.toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls.some((c) => String(c[0]).includes("docs-fetch"))).toBe(false);
  });

  it("hides Pay when the invoice is already paid", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
    const payload = buildPayLandingPayload({
      job: {
        customer: "Dovi Lesches",
        amount: 365,
        invoiceNo: "LE-2722",
        openBalance: 0,
        paid: true,
        payments: [{ amount: 365, method: "Credit card", date: "2026-09-15" }],
        serviceAddress: "216 Grand Street",
      },
      cardknoxUrl: "https://secure.cardknox.com/blzelectric?xAmount=365&xinvoice=LE-2722",
      linkAmount: 365,
      inv: "LE-2722",
      siteSlug: "blzelectric",
    });
    expect(payLandingAlreadyPaid(payload)).toBe(true);
    expect(payload.pd).toBe(1);
    expect(payload.d).toBe("Paid in full");
    const token = encodePayLanding(payload);
    renderPay(token);
    await waitForPayLoaded();
    expect(screen.getByTestId("pay-already-paid")).toHaveTextContent(/already paid|is paid/i);
    expect(screen.queryByTestId("pay-cta")).not.toBeInTheDocument();
    expect(screen.queryByTestId("pay-method-tabs")).not.toBeInTheDocument();
  });
});