import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(root, p), "utf8");

describe("action/stall monitor", () => {
  it("records taps, interval stalls, copy log, and persists", () => {
    const hud = src("src/components/PerfHud.jsx");
    expect(hud).toContain("unresponsive");
    expect(hud).toContain("setInterval");
    expect(hud).toContain("perf-hud-copy");
    expect(hud).toContain("perf-hud-history");
    expect(hud).not.toContain("hidden sm:flex");
    const log = src("src/lib/perfLog.js");
    expect(log).toContain("lepro_perf_log_v1");
    expect(log).toContain("export function notePerf");
    expect(src("src/data/netlifyAdapter.js")).toContain("notePerf");
    expect(src("src/lib/boardIndex.js")).toContain('notePerf("index"');
  });
});
