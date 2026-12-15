// boardIndex must group exactly like the live Customers board helpers.
import { describe, it, expect } from "vitest";
import { buildBoardIndex, scoreRow, parseQuery, rowComparator, unknownCustomersIndexed, chipBit } from "../src/lib/boardIndex.js";
import { buildCustomerBoardGroups } from "../src/lib/customerHierarchy.js";
import { unknownCustomers, clientKey, foldStrongCustomerGroups } from "../src/lib/customers.js";
import { matchesQuery, jobMatchesDocNumber, sortJobs, matchesFilter } from "../src/lib/stages.js";
import { makeBoardJobs, makeQboIndex } from "./fixtures/boardFixture.js";

/**
 * Reference implementation of Jobs.jsx baseGroups (the fuzzy c: → g:/q: fold),
 * copied verbatim in spirit so the indexed version is checked against it.
 */
function referenceFlatGroups(active, sort) {
  const map = new Map();
  for (const j of active) {
    const k = clientKey(j);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(j);
  }
  foldStrongCustomerGroups(map);
  return map;
}

const N = 3000;
const jobs = makeBoardJobs(N);
const qboIndex = makeQboIndex(N);
const active = jobs.filter((j) => j && !j._archived && !j._deleted);
const index = buildBoardIndex(jobs, qboIndex, { sort: "amount" });

describe("boardIndex parity with live grouping", () => {
  it("covers every active job exactly once, never archived/deleted", () => {
    const seen = new Map();
    for (const r of index.rows) {
      for (const j of r.allJobs) {
        seen.set(j.id, (seen.get(j.id) || 0) + 1);
        expect(!!j._archived || !!j._deleted).toBe(false);
      }
    }
    expect(seen.size).toBe(active.length);
    for (const [, n] of seen) expect(n).toBe(1);
    expect(index.activeCount).toBe(active.length);
  });

  it("parent rows match buildCustomerBoardGroups (keys, job sets, subs)", () => {
    const ref = buildCustomerBoardGroups(active, (l) => sortJobs(l, "amount"), qboIndex).filter((r) => r.kind === "parent");
    const mine = index.rows.filter((r) => r.kind === "parent");
    expect(mine.map((r) => r.key).sort()).toEqual(ref.map((r) => r.key).sort());
    for (const r of ref) {
      const m = index.byKey.get(r.key);
      expect(m.allJobs.map((j) => j.id).sort()).toEqual(r.jobs.map((j) => j.id).sort());
      expect(m.subs.map((s) => s.key).sort()).toEqual(r.subs.map((s) => s.key).sort());
      expect(m.name).toBe(r.name);
      expect(m.summary.due).toBeCloseTo(r.summary.due, 2);
    }
    expect(ref.length).toBeGreaterThan(0);
  });

  it("flat rows match the reference baseGroups fold minus parent-absorbed jobs", () => {
    const ref = buildCustomerBoardGroups(active, (l) => sortJobs(l, "amount"), qboIndex);
    const parentIds = new Set();
    for (const r of ref) if (r.kind === "parent") r.jobs.forEach((j) => parentIds.add(j.id));
    const refFlat = referenceFlatGroups(active, "amount");
    const expected = new Map();
    for (const [k, list] of refFlat) {
      const kept = list.filter((j) => !parentIds.has(j.id));
      if (kept.length) expected.set(k, kept.map((j) => j.id).sort());
    }
    // Live also drops jobs whose customer is a sub (effectiveHasParentCustomer) — those live under parents.
    const mine = new Map();
    for (const r of index.rows) if (r.kind !== "parent") mine.set(r.key, r.allJobs.map((j) => j.id).sort());
    expect([...mine.keys()].sort()).toEqual([...expected.keys()].sort());
    for (const [k, ids] of expected) expect(mine.get(k)).toEqual(ids);
  });

  it("row search score agrees with per-job matchesQuery / doc rules", () => {
    const queries = ["kabakov", "holdings 12", "250010", "inv 250020", "ZL700006", "chk1015", "nothing-here-xyz", "main"];
    for (const q of queries) {
      const pq = parseQuery(q);
      for (const r of index.rows) {
        const anyText = r.allJobs.some((j) => matchesQuery(j, q));
        const anyDoc = r.allJobs.some((j) => jobMatchesDocNumber(j, q));
        const s = scoreRow(r, pq);
        if (anyDoc) expect(s).toBe(100);
        else if (anyText) expect(s).toBe(10);
        else expect(s).toBe(0);
      }
    }
  });

  it("chip bitmask agrees with matchesFilter per row", () => {
    for (const r of index.rows) {
      for (const name of ["Active", "Unpaid", "Paid", "Estimates", "All"]) {
        const any = r.allJobs.some((j) => matchesFilter(j, name));
        expect(!!(r.chipMask & chipBit(name))).toBe(any);
      }
    }
  });

  it("unknownCustomersIndexed agrees with customers.unknownCustomers", () => {
    const list = [
      { id: "1005", name: "linked by id" },
      { id: "77777", name: active.find((j) => j.qboCustomerId)?.customer || "x" },
      { id: "88888", name: "Brand New Customer LLC" },
      { id: "99999", name: "VOID old card" },
      { id: "12121", name: active.find((j) => !j.qboCustomerId && j.customer)?.customer || "y" },
    ];
    const a = unknownCustomers(list, jobs).map((c) => c.id);
    const b = unknownCustomersIndexed(list, index).map((c) => c.id);
    expect(b).toEqual(a);
  });

  it("comparators are total and stable on precomputed keys", () => {
    for (const s of ["balance", "az", "recent"]) {
      const sorted = index.rows.slice().sort(rowComparator(s));
      expect(sorted.length).toBe(index.rows.length);
      if (s === "balance") for (let i = 1; i < sorted.length; i++) expect(sorted[i - 1].due >= sorted[i].due).toBe(true);
    }
  });
});
