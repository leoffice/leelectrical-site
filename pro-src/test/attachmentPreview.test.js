import { afterEach, describe, expect, it, vi } from "vitest";
import { attachmentPreviewPayload } from "../src/lib/attachmentPreview.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("attachmentPreviewPayload", () => {
  it("fetches bytes so the viewer can show the file on the page", async () => {
    const blob = new Blob(["%PDF-1.4"], { type: "application/pdf" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(blob, { status: 200, headers: { "content-type": "application/pdf" } }))
    );
    const payload = await attachmentPreviewPayload({
      name: "Rebate guide.pdf",
      url: "https://leelectrical.us/.netlify/functions/docs?key=file-aaron-rebate-20261007",
      mime: "application/pdf",
    });
    expect(payload.blob).toBeInstanceOf(Blob);
    expect(payload.filename).toBe("Rebate guide.pdf");
    expect(payload.title).toBe("Rebate guide.pdf");
  });

  it("builds a docs URL from a store key when url is missing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Blob(["%PDF-1.4"]), { status: 200 }))
    );
    const payload = await attachmentPreviewPayload({
      id: "file-aaron-est-20261007",
      name: "Hillside estimate",
      mime: "application/pdf",
    });
    expect(payload.blob).toBeInstanceOf(Blob);
    expect(payload.filename).toBe("Hillside estimate.pdf");
  });
});
