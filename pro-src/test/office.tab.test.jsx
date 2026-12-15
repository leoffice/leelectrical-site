// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import Office from "../src/views/Office.jsx";
import { visibleNavItems } from "../src/lib/tenantNav.js";
import { LE_TENANT_SEED, resolveTenantConfig } from "../src/lib/tenantConfig.js";

describe("Office Helen tab", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        const u = String(url);
        if (u.includes("/office/calls")) {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              calls: [
                {
                  id: "c-920",
                  createdAt: "2026-09-16T12:00:00.000Z",
                  from: "+17185551111",
                  to: "+19208161747",
                  inbound: true,
                  duration: 1.2,
                  recordingUrl: "https://hook/office/recording?id=c-920",
                  summary: "Asked about a panel.",
                },
              ],
            }),
          };
        }
        if (u.includes("/office/call")) {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              transcript: "Helen: How can I help?\nCaller: Panel upgrade.",
              recordingUrl: "https://hook/office/recording?id=c-920",
            }),
          };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is Office with a phone mark on the LE More list", () => {
    const le = resolveTenantConfig(LE_TENANT_SEED);
    const item = visibleNavItems(le).find((i) => i.to === "/office");
    expect(item).toMatchObject({ label: "Office", ic: "📞" });
  });

  it("lets you pick 920 or 320, read the transcript, and hear the audio", async () => {
    const user = userEvent.setup();
    render(<Office />);
    expect(screen.getByTestId("office-helen-page")).toBeInTheDocument();
    expect(screen.getByText("Office")).toBeInTheDocument();
    expect(screen.getByTestId("office-line-920")).toBeInTheDocument();
    expect(screen.getByTestId("office-line-320")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Asked about a panel.")).toBeInTheDocument());
    await user.click(screen.getByText("Asked about a panel."));
    expect(await screen.findByText(/Panel upgrade/)).toBeInTheDocument();
    expect(screen.getByTestId("office-call-audio")).toHaveAttribute(
      "src",
      "https://hook/office/recording?id=c-920",
    );
    await user.click(screen.getByTestId("office-line-320"));
    expect(fetch.mock.calls.some((c) => String(c[0]).includes("line=3203857608"))).toBe(true);
  });
});
