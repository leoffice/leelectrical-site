// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from "vitest";
import { screen, within, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { mockServer, renderApp } from "./helpers.jsx";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  window.location.hash = "#/";
});

describe("Office Report (Option C+)", () => {
  it("renders the daily office report page", async () => {
    mockServer();
    renderApp("#/office-report");
    expect(await screen.findByTestId("office-report")).toBeInTheDocument();
    expect(screen.getByText("Daily Office Report")).toBeInTheDocument();
    expect(screen.getByTestId("office-kpis")).toBeInTheDocument();
    expect(screen.getByTestId("office-sec-progress")).toBeInTheDocument();
    expect(screen.getByTestId("office-sec-unpaid")).toBeInTheDocument();
  });

  it("is reachable from mobile More menu", async () => {
    mockServer();
    renderApp("#/");
    const nav = screen.getByTestId("bottom-nav");
    fireEvent.click(within(nav).getByTestId("nav-more"));
    expect(within(await screen.findByTestId("nav-more-sheet")).getByText("Office")).toBeInTheDocument();
  });
});
