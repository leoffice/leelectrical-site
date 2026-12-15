import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(root, p), "utf8");

describe("snappy board / payment path", () => {
  it("keeps Add/Payment sheet state off DataCtx so the board does not re-render", () => {
    const store = src("src/state/store.jsx");
    expect(store).toContain("const NewJobCtx");
    expect(store).toContain("export function useNewJob");
    const dataBlock = store.split("const dataValue")[1].split("const toastValue")[0];
    expect(dataBlock).toContain("setNewJob");
    expect(dataBlock).not.toMatch(/^\s*newJob,/m);
  });

  it("caps the embedded Jobs list and offers Show more past 48", () => {
    const jobs = src("src/views/Jobs.jsx");
    expect(jobs).toContain("const LIST_AUTO_CAP = 48");
    expect(jobs).toContain("Show more");
    expect(jobs).toContain("export default React.memo(Jobs)");
  });

  it("does not mount the desktop Jobs pane on a phone-width job/customer page", () => {
    expect(src("src/views/JobDetail.jsx")).toContain("listPaneReady && desktopList");
    expect(src("src/views/CustomerView.jsx")).toContain("listPaneReady && desktopList");
    expect(src("src/views/JobDetail.jsx")).toContain("holdPromptScansForMs(25_000)");
  });
});
