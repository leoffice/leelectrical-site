import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(root, p), "utf8");

describe("live home uses indexed SmoothBoard", () => {
  it("App keep-alive and default route mount SmoothBoard, not Jobs", () => {
    const app = src("src/App.jsx");
    expect(app).toContain('import SmoothBoard from "./views/SmoothBoard.jsx"');
    expect(app).toContain('"/": <SmoothBoard />');
    expect(app).toContain("<SmoothBoard listActive={isJobsRoute} />");
    expect(app).not.toContain("<Jobs listActive={isJobsRoute} />");
    expect(app).not.toContain('"/": <Jobs />');
  });
  it("JobDetail and CustomerView keep the existing embedded Jobs pane", () => {
    expect(src("src/views/JobDetail.jsx")).toContain("<Jobs embedded");
    expect(src("src/views/CustomerView.jsx")).toContain("<Jobs embedded");
  });
  it("search box is a live input that pauses scanners and uses a real scroller", () => {
    const board = src("src/views/SmoothBoard.jsx");
    expect(board).toContain("holdPromptScansForMs");
    expect(board).toContain("useVirtualizer");
    expect(board).toContain("smooth-board-scroller");
    expect(board).not.toContain("useWindowVirtualizer");
  });
  it("does not rebuild the board index under an open sheet", () => {
    const board = src("src/views/SmoothBoard.jsx");
    expect(board).toContain("anySheetOpen");
    expect(board).toContain("subscribeSheets");
    expect(board).toContain("sheetsBlock");
  });
});
