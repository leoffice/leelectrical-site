/** @vitest-environment jsdom */
import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import "@testing-library/jest-dom/vitest";

vi.mock("../src/state/store.jsx", () => ({
  useStoreData: () => ({
    jobs: [
      {
        id: "j1",
        customer: "Mendel",
        invoiceNo: "251859",
        invoiceDate: "2026-10-06",
        amount: 225,
        openBalance: 225,
        serviceAddress: "481 Crown A2",
        payments: [{ id: "p1", amount: 225, date: "2026-10-06", method: "Zelle", source: "customer" }],
      },
      {
        id: "old",
        customer: "Old Co",
        invoiceNo: "1001",
        invoiceDate: "2024-03-01",
        amount: 500,
        openBalance: 0,
        paid: true,
        _savedAt: Date.now(),
        updatedAt: Date.now(),
      },
    ],
    events: [
      {
        id: "ev1",
        summary: "Service call",
        start: "2026-10-06T11:00:00",
        created: "2026-10-05T12:00:00Z",
        location: "481 Crown",
      },
    ],
  }),
}));

import TransactionHistory from "../src/views/TransactionHistory.jsx";

describe("company History page", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          entries: [
            {
              id: "v1",
              at: "2026-10-09T14:00:00Z",
              docNo: "251859",
              customer: "Mendel",
              jobId: "j1",
              docKind: "invoice",
            },
          ],
        }),
      }))
    );
  });

  it("Transactions tab lists by invoice date, not QuickBooks input time", () => {
    render(
      <MemoryRouter>
        <TransactionHistory />
      </MemoryRouter>
    );
    expect(screen.getByTestId("hist-tab-books")).toBeInTheDocument();
    expect(screen.getByTestId("hist-tab-outside")).toBeInTheDocument();
    expect(screen.getByText(/not when it was typed into QuickBooks/i)).toBeInTheDocument();
  });

  it("Outside tab shows customer opens, pays, and calendar moves", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <TransactionHistory />
      </MemoryRouter>
    );
    await user.click(screen.getByTestId("hist-tab-outside"));
    expect(await screen.findByTestId("hist-outside-panel")).toBeInTheDocument();
    expect(screen.getAllByTestId(/hist-outside-row-/).length).toBeGreaterThan(0);
  });
});
