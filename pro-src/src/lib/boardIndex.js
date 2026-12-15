// Board index — the one O(n) pass that turns ~4k jobs into ~1.5k customer rows.
//
// Why this exists (Levi 2026-09-09: "double the data and still not slow"):
// the live Customers board rebuilt its grouping, re-scored every job and
// re-sorted with per-comparison Set allocations on every keystroke pause and
// every poll. Here the expensive work runs ONCE per jobs snapshot, off the
// input path, and everything a keystroke / sort / chip needs is precomputed on
// the row: search haystack, doc-number haystack, chip bitmask, sort keys.
//
// Grouping semantics mirror views/Jobs.jsx (baseGroups + buildCustomerBoardGroups)
// exactly — same keys, same parent/sub rollups, same fuzzy name folding — but
// with indexed lookups instead of nested scans. boardIndex.parity.test.js
// asserts row/job coverage against the live helpers.

import {
  boardCustomerLabel,
  clientKey,
  customerAmountSummary,
  customerContact,
  foldStrongCustomerGroups,
  normalizeCustomer,
  oldestOpenInvoiceAgeDays,
  totalBalanceDue,
} from "./customers.js";
import {
  buildQboHierarchyCtx,
  effectiveHasParentCustomer,
  effectiveParentBoardKey,
  parentDisplayName,
} from "./customerHierarchy.js";
import {
  FILTER_NAMES,
  jobMatchesDocNumber,
  jobSearchHay,
  matchesFilter,
  normalizeDocSearchToken,
  sortJobs,
} from "./stages.js";
import { needsAttentionJob } from "./jobAwareness.js";
import { customerRecencyTs } from "./customerRecency.js";
import { notePerf } from "./perfLog.js";

/** Bit for each chip in FILTER_NAMES order — row.chipMask & chipBit("Unpaid"). */
const CHIP_BIT = new Map(FILTER_NAMES.map((n, i) => [n, 1 << i]));
export const chipBit = (name) => CHIP_BIT.get(name) || 0;

const isActive = (j) => j && !j._archived && !j._deleted;

/** Payment refs / confirmations per job — the part of doc search hay misses. */
function paymentRefHay(job) {
  const pays = Array.isArray(job.payments) ? job.payments : [];
  const legacy = job.payment ? [job.payment] : [];
  const out = [];
  for (const p of pays.concat(legacy)) {
    if (!p || p._deleted || p.deletedAt) continue;
    for (const raw of [p.ref, p.confirmation, p.qboPaymentId, p.checkNo]) {
      const tok = String(raw || "").toLowerCase().trim();
      if (tok) out.push(tok);
    }
  }
  return out.join(" ");
}

/** Everything a view needs about one customer row, computed once. */
function makeRow({ kind, key, name, jobs, subs, sort, ctx }) {
  const sorted = sortJobs(jobs, sort);
  const allJobs = subs && subs.length ? sorted.concat(subs.flatMap((s) => s.jobs)) : sorted;
  const summary = customerAmountSummary(allJobs);
  let chipMask = 0;
  let needsAttention = false;
  const hayParts = [];
  const docParts = [];
  for (const j of allJobs) {
    for (const n of FILTER_NAMES) if (matchesFilter(j, n)) chipMask |= CHIP_BIT.get(n);
    if (!needsAttention && needsAttentionJob(j)) needsAttention = true;
    hayParts.push(jobSearchHay(j));
    const inv = String(j.invoiceNo || "").toLowerCase();
    const est = String(j.estimateNo || "").toLowerCase();
    if (inv) docParts.push(inv);
    if (est) docParts.push(est);
    const pr = paymentRefHay(j);
    if (pr) docParts.push(pr);
  }
  const rowName = name || "(no customer)";
  return {
    kind, // "parent" | "group" | "single"
    key,
    name: rowName,
    jobs: sorted, // direct jobs (parents: billed to parent; groups: all)
    subs: subs || [],
    allJobs, // direct + sub jobs — what Balance rows show / sum
    summary,
    due: totalBalanceDue(allJobs),
    azKey: normalizeCustomer(rowName) || "￿",
    recencyTs: customerRecencyTs(key, allJobs),
    hay: hayParts.join("\n"),
    docHay: docParts.join(" "),
    chipMask,
    needsAttention,
    oldestAgeDays: oldestOpenInvoiceAgeDays(allJobs),
    contact: customerContact(allJobs),
    ctx,
  };
}

/**
 * Build the board index for one jobs snapshot.
 * @param {Array} jobs   overlay-applied jobs (store.jobs)
 * @param {Array} qboIndex  QuickBooks customer index (may be empty)
 * @param {{sort?: string}} opts  job sort inside a row (stages SORT key)
 */
export function buildBoardIndex(jobs, qboIndex = [], opts = {}) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const sort = opts.sort || "amount";
  const ctx = buildQboHierarchyCtx(qboIndex);
  const active = [];
  let archivedCount = 0;
  for (const j of jobs || []) {
    if (!j || j._deleted) continue;
    if (j._archived) archivedCount += 1;
    else active.push(j);
  }

  // ---- 1. parents vs standalone (one pass) -------------------------------
  const parentMap = new Map(); // parentKey -> jobs whose customer is a sub of that parent
  const standaloneMap = new Map(); // clientKey -> jobs with no parent link
  const nonParentByQbo = new Map(); // qboCustomerId -> jobs (candidates for "billed to parent")
  const nonParentByName = new Map(); // normalized customer/businessName -> jobs
  for (const j of active) {
    const pk = effectiveParentBoardKey(j, ctx);
    if (pk) {
      if (!parentMap.has(pk)) parentMap.set(pk, []);
      parentMap.get(pk).push(j);
      continue;
    }
    const k = clientKey(j);
    if (!standaloneMap.has(k)) standaloneMap.set(k, []);
    standaloneMap.get(k).push(j);
    if (!effectiveHasParentCustomer(j, ctx)) {
      const qid = String(j.qboCustomerId || "").trim();
      if (qid) {
        if (!nonParentByQbo.has(qid)) nonParentByQbo.set(qid, []);
        nonParentByQbo.get(qid).push(j);
      }
      const n = normalizeCustomer(j.customer);
      const b = normalizeCustomer(j.businessName);
      for (const nm of new Set([n, b].filter(Boolean))) {
        if (!nonParentByName.has(nm)) nonParentByName.set(nm, []);
        nonParentByName.get(nm).push(j);
      }
    }
  }

  // ---- 2. jobs billed directly to a parent fold into the parent row -------
  // Same result as customerHierarchy.directJobsForParent, via index lookups.
  const absorbed = new Set();
  const parentDirect = new Map();
  for (const pk of parentMap.keys()) {
    let direct = [];
    if (pk.startsWith("p:q:")) direct = nonParentByQbo.get(pk.slice(4)) || [];
    else if (pk.startsWith("p:c:")) direct = nonParentByName.get(pk.slice(4)) || [];
    if (!direct.length) continue;
    const uniq = [];
    for (const j of direct) {
      if (absorbed.has(j.id)) continue;
      absorbed.add(j.id);
      uniq.push(j);
    }
    parentDirect.set(pk, uniq);
  }
  if (absorbed.size) {
    for (const [k, list] of [...standaloneMap]) {
      const remaining = list.filter((j) => !absorbed.has(j.id));
      if (remaining.length) standaloneMap.set(k, remaining);
      else standaloneMap.delete(k);
    }
  }

  // ---- 3. fold unlinked cards only on a 3-point identity match ----------
  // Same rule as Jobs.jsx. A one-word person name is not a match.
  foldStrongCustomerGroups(standaloneMap);

  // ---- 4. rows ------------------------------------------------------------
  const rows = [];
  const byKey = new Map();
  const jobToRow = new Map();
  const qboIds = new Set();
  const linkedNames = new Set(); // names on jobs that already carry a QBO id

  for (const [pk, subJobs] of parentMap) {
    const direct = parentDirect.get(pk) || [];
    const subMap = new Map();
    for (const j of subJobs) {
      const sk = clientKey(j);
      if (!subMap.has(sk)) subMap.set(sk, []);
      subMap.get(sk).push(j);
    }
    const subs = [...subMap.entries()].map(([key, list]) => {
      const sorted = sortJobs(list, sort);
      return {
        key,
        name: sorted[0]?.businessName || sorted[0]?.customer || "(sub)",
        jobs: sorted,
        summary: customerAmountSummary(sorted),
      };
    });
    const all = sortJobs(subJobs.concat(direct), sort);
    const name =
      parentDisplayName(all[0], active, ctx) ||
      all[0]?.parentCustomerName ||
      all[0]?.businessName ||
      all[0]?.customer ||
      "(parent)";
    // Live board: parent row "jobs" = every job under the parent (subs + direct).
    const row = makeRow({ kind: "parent", key: pk, name, jobs: all, subs, sort, ctx });
    row.allJobs = row.jobs; // already includes subs — don't double count
    row.summary = customerAmountSummary(row.jobs);
    row.due = totalBalanceDue(row.jobs);
    rows.push(row);
  }

  for (const [k, list] of standaloneMap) {
    const name = boardCustomerLabel(list[0], list);
    rows.push(
      makeRow({ kind: list.length === 1 ? "single" : "group", key: k, name, jobs: list, subs: [], sort, ctx })
    );
  }

  for (const r of rows) {
    byKey.set(r.key, r);
    for (const j of r.allJobs) {
      jobToRow.set(j.id, r.key);
      const qid = String(j.qboCustomerId || "").trim();
      if (!qid) continue;
      qboIds.add(qid);
      for (const nm of [j.customer, j.personName, j.businessName]) {
        const n = normalizeCustomer(nm);
        if (n) linkedNames.add(n);
      }
    }
  }

  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
  notePerf("index", t1 - t0, { jobs: (jobs || []).length, rows: rows.length });
  return {
    rows,
    byKey,
    jobToRow,
    qboIds,
    linkedNames,
    activeCount: active.length,
    archivedCount,
    jobCount: (jobs || []).length,
    ctx,
    sort,
    builtMs: t1 - t0,
    builtAt: Date.now(),
  };
}

/* ------------------------------------------------------------------------ */
/* Per-keystroke helpers — all O(rows), never O(jobs).                        */
/* ------------------------------------------------------------------------ */

/** Search words + normalized doc token for a query. */
export function parseQuery(q) {
  const raw = String(q || "").toLowerCase().trim();
  if (!raw) return null;
  const words = raw.split(/\s+/).filter(Boolean);
  const docTok = normalizeDocSearchToken(raw);
  return { raw, words, docTok: docTok && docTok.length >= 3 ? docTok : "" };
}

/**
 * Row search score — 100 = invoice/estimate/payment # hit, 10 = text hit, 0 = miss.
 * Text hit = every word appears somewhere in the row's jobs (same rule as
 * stages.matchesQuery, applied per row instead of per job).
 */
export function scoreRow(row, pq) {
  if (!pq) return 10;
  if (pq.docTok && row.docHay && row.docHay.includes(pq.docTok)) {
    // Confirm with the exact per-job rule (handles prefix/suffix edge cases).
    for (const j of row.allJobs) if (jobMatchesDocNumber(j, pq.raw)) return 100;
  }
  for (const w of pq.words) if (!row.hay.includes(w)) return 0;
  return 10;
}

/** Comparator on precomputed keys — no work inside the comparison. */
export function rowComparator(custSort) {
  if (custSort === "az") return (a, b) => (a.azKey < b.azKey ? -1 : a.azKey > b.azKey ? 1 : 0);
  if (custSort === "recent") return (a, b) => b.recencyTs - a.recencyTs || (a.azKey < b.azKey ? -1 : 1);
  return (a, b) => (b.due || 0) - (a.due || 0) || (a.azKey < b.azKey ? -1 : a.azKey > b.azKey ? 1 : 0);
}

/** Refresh recency stamps in place after a touch (O(rows), no re-grouping). */
export function refreshRecency(index) {
  if (!index) return index;
  for (const r of index.rows) r.recencyTs = customerRecencyTs(r.key, r.allJobs);
  return index;
}

/**
 * QBO customers not yet on the board — indexed version of customers.unknownCustomers.
 * Same rule: skip void cards, skip ids/names already present.
 */
export function unknownCustomersIndexed(list, index) {
  if (!index) return [];
  const out = [];
  const isVoid = (v) => /\bvoid\b/i.test(String(v || "").trim());
  for (const c of Array.isArray(list) ? list : []) {
    if (!c) continue;
    if (isVoid(c.name) || isVoid(c.businessName) || isVoid(c.personName)) continue;
    const id = c.id != null ? String(c.id).trim() : "";
    if (id && index.qboIds.has(id)) continue;
    let linked = false;
    for (const nm of [c.name, c.personName, c.businessName]) {
      const n = normalizeCustomer(nm);
      if (n && index.linkedNames.has(n)) {
        linked = true;
        break;
      }
    }
    if (linked) continue;
    out.push(c);
  }
  return out;
}
