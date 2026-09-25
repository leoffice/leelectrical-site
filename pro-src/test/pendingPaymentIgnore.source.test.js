import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("pending payment Ignore + tap feedback wiring", () => {
  it("exposes Ignore at the top of the payment card", () => {
    const src = readFileSync(join(root, "src/components/PendingPaymentPrompts.jsx"), "utf8");
    expect(src).toMatch(/pending-payment-ignore-top/);
    expect(src).toMatch(/Ignore — already recorded/);
    expect(src).toMatch(/pickQboCustomer/);
    expect(src).toMatch(/paymentJobRank/);
  });

  it("parks Where-does-it-go in the left Transaction rail (no full-screen lock)", () => {
    const src = readFileSync(join(root, "src/components/PendingPaymentPrompts.jsx"), "utf8");
    // Levi 2026-09-08: never cover the app — rail dock + notification bar only.
    expect(src).toMatch(/data-prompt-dock="rail"/);
    // Left dock only — left+right stretch covered the phone (Levi 2026-09-25).
    expect(src).not.toMatch(/left-2 right-2 lg:right-auto/);
    expect(src).toMatch(/setNotificationBucket/);
    expect(src).toMatch(/subscribeNotificationOpen/);
    expect(src).not.toMatch(/registerSheet/);
    expect(src).not.toMatch(/lockBodyScroll/);
    expect(src).not.toMatch(/bg-black\/40/);
    // Chunked rank — never sync-scan ~4k jobs on the open frame.
    expect(src).toMatch(/rankJobsForPaymentAsync/);
    // Do not gate opening the card on loading (was freezing swipe until board ready).
    expect(src).not.toMatch(/if \(loading && !current\) return/);
    expect(src).not.toMatch(/if \(IS_TEST \|\| loading \|\| !current\) return null/);
  });

  it("does not full-rank ~4k jobs on unmatched Where-does-it-go open", () => {
    const src = readFileSync(join(root, "src/components/PendingPaymentPrompts.jsx"), "utf8");
    // V486: unmatched card stays locked with empty search — no first-paint rank.
    expect(src).toMatch(/wantsFullRank/);
    expect(src).toMatch(/Do NOT seed pickQuery with payer name on open/);
    expect(src).toMatch(/setPickQuery\(""\)/);
    expect(src).toMatch(/setPickLocked\(true\)/);
    // Sync full-board fallback was a freeze landmine under AbortError.
    expect(src).not.toMatch(/ranked = rankJobsForPayment\(/);
    expect(src).toMatch(/EMPTY_RANKED/);
    expect(src).toMatch(/holdPromptScansForMs/);
  });

  it("defers heavy scanners until payment sheet clears", () => {
    const app = readFileSync(join(root, "src/App.jsx"), "utf8");
    expect(app).toMatch(/bootPayments/);
    expect(app).toMatch(/bootHeavy/);
    expect(app).toMatch(/anySheetOpen/);
    expect(app).toMatch(/subscribeSheets/);
    expect(app).toMatch(/PendingPaymentPrompts/);
  });

  it("boots global tap flash + haptic", () => {
    const main = readFileSync(join(root, "src/main.jsx"), "utf8");
    const css = readFileSync(join(root, "src/index.css"), "utf8");
    expect(main).toMatch(/installGlobalTapFeedback/);
    expect(css).toMatch(/le-press-flash/);
  });
});
