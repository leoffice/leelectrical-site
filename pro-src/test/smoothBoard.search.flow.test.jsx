/** @vitest-environment jsdom */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import { mockServer, renderApp } from "./helpers.jsx";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  window.location.hash = "#/";
});

describe("live Customers search", () => {
  it("search box stays typed and filters the board to the matching customer", async () => {
    mockServer({
      jobs: [
        { id: "A", customer: "Zeta Inc", title: "Big", amount: "$9,000", invoiceNo: "9001", paid: false, status: {} },
        { id: "B", customer: "Alpha Corp", title: "Mid", amount: "$500", invoiceNo: "9002", paid: false, status: {} },
        { id: "C", customer: "Mid Co", title: "Small", amount: "$100", invoiceNo: "9003", paid: false, status: {} },
      ],
    });
    const user = userEvent.setup();
    renderApp("#/");
    await screen.findByTestId("balance-list");
    const box = screen.getByLabelText("Search jobs");
    await user.type(box, "zeta");
    expect(box).toHaveValue("zeta");
    await waitFor(() => {
      expect(screen.getByText("Zeta Inc")).toBeInTheDocument();
      expect(screen.queryByText("Alpha Corp")).toBeNull();
      expect(screen.queryByText("Mid Co")).toBeNull();
    });
  });
});
