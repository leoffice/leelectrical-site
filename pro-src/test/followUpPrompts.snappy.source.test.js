// Source guards: Unsent Invoice / reminder popups stay tappable during jobs load.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("FollowUp / Unsent reminder snappy during board load", () => {
  it("parks reminders in the left notification rail (no covering sheet lock)", () => {
    const src = readFileSync(join(root, "src/components/FollowUpPrompts.jsx"), "utf8");
    expect(src).toMatch(/setNotificationBucket/);
    expect(src).toMatch(/subscribeNotificationOpen/);
    expect(src).not.toMatch(/registerSheet/);
    expect(src).toMatch(/useDeferredValue\(jobs\)/);
    expect(src).toMatch(/useDeferredValue\(events\)/);
  });

  it("uses the shared prompt scanner — no in-component buildPromptQueue", () => {
    const src = readFileSync(join(root, "src/components/FollowUpPrompts.jsx"), "utf8");
    expect(src).toMatch(/requestScan/);
    expect(src).toMatch(/subscribePromptScan/);
    expect(src).not.toMatch(/buildPromptQueue\(/);
    expect(src).toMatch(/if \(currentTickRef\.current\) return/);
    // Do not hard-gate the whole rebuild on loading alone (unsent needs jobs).
    expect(src).toMatch(
      /if \(loading && !\(deferredJobs\?\.length \|\| deferredEvents\?\.length\)\) return/
    );
  });

  it("promptScanner pauses while sheets are open", () => {
    const src = readFileSync(join(root, "src/lib/promptScanner.js"), "utf8");
    expect(src).toMatch(/anySheetOpen/);
    expect(src).toMatch(/subscribeSheets/);
    expect(src).toMatch(/yieldToInput/);
  });
});
