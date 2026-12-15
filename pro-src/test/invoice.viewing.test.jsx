// @vitest-environment jsdom
// Job-detail / invoice-viewing area fixes:
//   #54 calendar opens under office@leelectrical.us
//   #44 jobs-list Invoice offers View (full-screen PDF) as well as Send
//   #45 document-fetch stage wording (Requesting -> Fetching from QuickBooks -> Ready)
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import { HashRouter } from "react-router-dom";
import { StoreProvider } from "../src/state/store.jsx";
import { CalSheet, QuickSendSheet, PDF_STAGES, calAccount } from "../src/components/JobSheets.jsx";
import { enableQboDocsForTests, mockServer } from "./helpers.jsx";

// This harness runs without vitest globals:true, so RTL's afterEach auto-cleanup
// isn't registered — unmount explicitly to avoid DOM leaking between tests.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  window.location.hash = "#/";
});

// Production defaults send/view-through-QB off; these suites assert the QB view path.
beforeEach(() => {
  enableQboDocsForTests();
  if (!URL.createObjectURL) {
    URL.createObjectURL = vi.fn(() => "blob:test-local-doc");
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test-local-doc");
  }
  if (!URL.revokeObjectURL) {
    URL.revokeObjectURL = vi.fn();
  } else {
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  }
});

const JOB = {
  id: "J-cal-test",
  customer: "Peretz Chein",
  amount: "$2,300",
  invoiceNo: "251841",
  email: "p@x.com",
  status: {},
};

const renderNode = (node) =>
  render(
    <HashRouter>
      <StoreProvider>{node}</StoreProvider>
    </HashRouter>
  );

describe("#54 calendar opens the office account", () => {
  it("Open in G-Calendar targets office@leelectrical.us via ?authuser and jumps to the date", async () => {
    mockServer();
    const openSpy = vi.fn(() => ({ focus() {} }));
    vi.stubGlobal("open", openSpy);
    const user = userEvent.setup();

    renderNode(
      <CalSheet job={{ ...JOB, status: { Scheduled: { s: "done", d: "2026-07-10" } } }} onClose={() => {}} />
    );
    await user.click(await screen.findByTestId("open-gcal"));

    expect(openSpy).toHaveBeenCalledTimes(1);
    const url = String(openSpy.mock.calls[0][0]);
    // The calendar account is now read from tenant_config rather than a
    // module const; for the LE tenant it resolves to the same mailbox.
    expect(calAccount()).toBe("office@leelectrical.us");
    expect(url).toContain("calendar.google.com");
    expect(url).toContain("authuser=" + encodeURIComponent("office@leelectrical.us")); // office%40leelectrical.us
    expect(url).toContain("2026/07/10"); // date deep-link preserved
  });

  it("Open in calendar deep-links the in-app schedule", async () => {
    mockServer();
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderNode(
      <CalSheet job={{ ...JOB, status: { Scheduled: { s: "done", d: "2026-07-10" } } }} onClose={onClose} />
    );
    await user.click(await screen.findByTestId("open-in-calendar"));
    expect(onClose).toHaveBeenCalled();
    const raw = sessionStorage.getItem("lepro_calendar_pick");
    expect(raw).toBeTruthy();
    const pick = JSON.parse(raw);
    expect(pick.focusDate).toBe("2026-07-10");
  });
});

describe("#44 jobs-list Invoice offers View as well as Send", () => {
  it("QuickSendSheet shows View/Pay Invoice, View Details, View File, and Send options", async () => {
    mockServer();
    renderNode(<QuickSendSheet job={JOB} onClose={() => {}} />);

    expect(await screen.findByText("View/Pay Invoice")).toBeInTheDocument();
    expect(screen.getByText("View Details")).toBeInTheDocument();
    expect(screen.getByText("View File")).toBeInTheDocument();
    expect(screen.getByText(/Send with Payment Link/i)).toBeInTheDocument();
  });

  it("Send with Payment Link skips Opening picker and opens the confirm window", async () => {
    mockServer();
    const user = userEvent.setup();
    renderNode(<QuickSendSheet job={JOB} onClose={() => {}} />);
    await user.click(screen.getByTestId("send-with-pay"));
    expect(screen.queryByText("Opening…")).not.toBeInTheDocument();
    expect(await screen.findByTestId("send-confirm-intro")).toBeInTheDocument();
  });

  it("View/Pay Invoice expands condensed line items (description, qty, amount)", async () => {
    mockServer();
    const user = userEvent.setup();
    const job = {
      ...JOB,
      invoiceLines: [
        { description: "Panel upgrade", qty: 1, unitPrice: 2000 },
        { description: "Permit fee", qty: 1, unitPrice: 300 },
      ],
    };
    renderNode(<QuickSendSheet job={job} onClose={() => {}} />);
    await user.click(await screen.findByText("View/Pay Invoice"));
    expect(await screen.findByTestId("doc-condensed-lines")).toBeInTheDocument();
    expect(screen.getByText("Panel upgrade")).toBeInTheDocument();
    expect(screen.getByText("Permit fee")).toBeInTheDocument();
  });
});

describe("#44/#45 PDF viewing: local open + background QBO fetch", () => {
  it("generates invoice PDF CLIENT-SIDE (no server fetch) when job has invoice data", async () => {
    const srv = mockServer(); // docs empty -> local gen path
    const user = userEvent.setup();

    renderNode(<QuickSendSheet job={JOB} onClose={() => {}} />);
    await user.click(await screen.findByText("View Details"));

    // In-app viewer — no auto-download; generate-doc never hit.
    expect(await screen.findByTestId("local-doc-viewer")).toBeInTheDocument();
    expect(screen.getByTestId("local-doc-download")).toBeInTheDocument();
    expect(screen.queryByText("Generating your PDF — a few seconds…")).toBeNull();
    expect(srv.calls.some((c) => c.path === "generate-doc")).toBe(false);
  });

  it("falls back to QBO fetch stages when job has no billable lines", async () => {
    const bare = { ...JOB, amount: "", invoiceLines: [] };
    const srv = mockServer();
    const user = userEvent.setup();

    renderNode(<QuickSendSheet job={bare} onClose={() => {}} />);
    await user.click(await screen.findByText("View File"));

    expect(await screen.findByText("Fetching from QuickBooks — a few seconds…")).toBeInTheDocument();
    const bar = document.querySelector('[aria-label="Document status"]');
    expect(bar).not.toBeNull();
    PDF_STAGES.forEach((s) => expect(bar.textContent).toContain(s));

    srv.state.docs["inv-251841"] = "%PDF-1.4 fetched";
    await waitFor(() => expect(screen.getByTestId("local-doc-viewer")).toBeInTheDocument(), {
      timeout: 7000,
    });
  }, 12000);
});
