// @vitest-environment jsdom
// Calendar keep-alive: leaving and returning to /today must not remount
// (rebucket ~4k jobs was the ~3s calendar toggle — Levi 2026-09-09).
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HashRouter } from "react-router-dom";
import "@testing-library/jest-dom/vitest";
import App from "../src/App.jsx";
import { StoreProvider } from "../src/state/store.jsx";
import { TenantProvider } from "../src/state/tenant.jsx";
import { mockServer } from "./helpers.jsx";

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.location.hash = "#/";
});

function mount(hash = "#/today") {
  mockServer({
    jobs: Array.from({ length: 40 }, (_, i) => ({
      id: "J-" + i,
      customer: "Cust " + (i % 10),
      businessName: "Cust " + (i % 10),
      title: "Job " + i,
      amount: "$" + (100 + i),
      openBalance: i % 2 ? 50 : 0,
      invoiceNo: i % 2 ? String(250000 + i) : "",
      paid: i % 2 === 0,
      followUp: i % 5 === 0 ? { date: "2026-09-09", text: "Call" } : undefined,
      status: { Lead: { s: "done", d: "2026-07-01" } },
      updatedAt: 1719000000000 + i,
    })),
    events: [
      {
        id: "ev1",
        summary: "Site visit",
        start: { dateTime: "2026-09-09T10:00:00" },
        end: { dateTime: "2026-09-09T11:00:00" },
      },
    ],
  });
  window.location.hash = hash;
  return render(
    <HashRouter>
      <StoreProvider>
        <TenantProvider>
          <App />
        </TenantProvider>
      </StoreProvider>
    </HashRouter>
  );
}

describe("Calendar keep-alive", () => {
  it("keeps the Today tree mounted when navigating away and back", async () => {
    mount("#/today");
    await waitFor(() => {
      expect(screen.getByTestId("today-keepalive")).toBeInTheDocument();
    });
    const host = screen.getByTestId("today-keepalive");
    expect(host).not.toHaveAttribute("hidden");
    expect(screen.getByTestId("calendar-view")).toBeInTheDocument();

    const jobsLink =
      document.querySelector('a[href="#/"]') ||
      document.querySelector('nav a[href="#/"]') ||
      screen.queryByText(/^Customers$/i) ||
      screen.queryByText(/^Jobs$/i);
    expect(jobsLink).toBeTruthy();
    await act(async () => {
      fireEvent.click(jobsLink);
      window.location.hash = "#/";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    await waitFor(() => {
      const again = screen.getByTestId("today-keepalive");
      expect(again).toHaveAttribute("hidden");
    });
    expect(screen.getByTestId("today-keepalive")).toBe(host);

    await act(async () => {
      window.location.hash = "#/today";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    await waitFor(() => {
      expect(screen.getByTestId("today-keepalive")).not.toHaveAttribute("hidden");
    });
    expect(screen.getByTestId("today-keepalive")).toBe(host);
    expect(screen.getByTestId("calendar-view")).toBeInTheDocument();
  });
});
