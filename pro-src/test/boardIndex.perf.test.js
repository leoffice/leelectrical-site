// Budget gates for the smooth board at 2× live data. Fails the build if the
// index or the per-keystroke path regresses. Numbers are wall-clock in Node;
// browser main thread is comparable or faster.
import { describe, it, expect } from "vitest";
import { buildBoardIndex, parseQuery, scoreRow, rowComparator } from "../src/lib/boardIndex.js";
import { makeBoardJobs, makeQboIndex } from "./fixtures/boardFixture.js";

const now = () => performance.now();
const BUDGET = {
  build4k: 400, // one-time per snapshot, runs off the input path
  build8k: 800,
  search8k: 25, // per keystroke pause: score + filter + sort ~3k rows
  sort8k: 15,
};

function bench(fn, reps = 3) {
  let best = Infinity;
  for (let i = 0; i < reps; i++) {
    const t = now();
    fn();
    best = Math.min(best, now() - t);
  }
  return best;
}

describe("boardIndex budgets", () => {
  it("builds 4k jobs within budget", () => {
    const jobs = makeBoardJobs(4000);
    const q = makeQboIndex(4000);
    const ms = bench(() => buildBoardIndex(jobs, q));
    // eslint-disable-next-line no-console
    console.log(`[boardIndex] build 4k: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(BUDGET.build4k);
  });

  it("builds 8k jobs within budget and stays ~linear", () => {
    const jobs = makeBoardJobs(8000);
    const q = makeQboIndex(8000);
    const ms = bench(() => buildBoardIndex(jobs, q));
    // eslint-disable-next-line no-console
    console.log(`[boardIndex] build 8k: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(BUDGET.build8k);
  });

  it("keystroke path (score + filter + sort) at 8k stays under budget", () => {
    const jobs = makeBoardJobs(8000);
    const index = buildBoardIndex(jobs, makeQboIndex(8000));
    const queries = ["kab", "kabakov 12", "250", "inv 250020", "main st", "holdings"];
    let worst = 0;
    for (const qs of queries) {
      const ms = bench(() => {
        const pq = parseQuery(qs);
        const hits = [];
        for (const r of index.rows) {
          const s = scoreRow(r, pq);
          if (s) hits.push([s, r]);
        }
        hits.sort((a, b) => b[0] - a[0] || rowComparator("balance")(a[1], b[1]));
      });
      worst = Math.max(worst, ms);
    }
    // eslint-disable-next-line no-console
    console.log(`[boardIndex] worst keystroke path 8k (${index.rows.length} rows): ${worst.toFixed(1)} ms`);
    expect(worst).toBeLessThan(BUDGET.search8k);
  });

  it("sorting 8k-derived rows by each key stays under budget", () => {
    const index = buildBoardIndex(makeBoardJobs(8000), makeQboIndex(8000));
    for (const s of ["balance", "az", "recent"]) {
      const ms = bench(() => index.rows.slice().sort(rowComparator(s)));
      expect(ms).toBeLessThan(BUDGET.sort8k);
    }
  });
});
