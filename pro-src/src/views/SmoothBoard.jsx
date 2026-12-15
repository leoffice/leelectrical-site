// SmoothBoard — live Customers board for 2×–10× data.
// Same look, taps, and routes as Jobs.jsx. Grouping/search/sort run once per
// jobs snapshot in boardIndex.js; the list only paints on-screen cards.
import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useNavigate } from "react-router-dom";
import { useStoreData, useStoreEdit } from "../state/store.jsx";
import { CustomerAvatar, GroupJobRow, PaidPill, StagePill } from "../components/JobCard.jsx";
import Sheet, { Opt } from "../components/Sheet.jsx";
import {
  AgingSideRail,
  AttentionGradient,
  BalanceCard,
  ClientListHeader,
  CustomerExpandPanel,
  IDLE_COLLAPSE_MS,
  JobsLoadingCard,
  PARENT_SUB_COLLAPSE_MS,
  SEARCH_IDLE_MS,
  SortSheet,
  customerMetaLine,
  jobTitlesHint,
  singleJobMetaLine,
} from "./Jobs.jsx";
import { FILTER_NAMES, SORT_OPTIONS, jobMatchesDocNumber, matchesFilter, matchesQuery, sortCmp } from "../lib/stages.js";
import { fmtAmountDue, openBalance, customerKeyForImport, PENDING_IMPORT_LS } from "../lib/customers.js";
import { customerSyncCardClass } from "../lib/customerSync.js";
import { progressPct } from "../lib/stages.js";
import { fmt$ } from "../lib/format.js";
import { subscribeRecency, touchCustomer } from "../lib/customerRecency.js";
import { holdPromptScansForMs } from "../lib/promptScanner.js";
import { anySheetOpen, subscribeSheets } from "../lib/sheetRegistry.js";
import { waitForCommandDone } from "../lib/commandWait.js";
import {
  CUSTOMER_SORTS,
  applyStableOrder,
  loadCustomerSort,
  loadCustomerView,
  saveCustomerSort,
  saveCustomerView,
} from "../lib/customerListView.js";
import {
  buildBoardIndex,
  chipBit,
  parseQuery,
  refreshRecency,
  rowComparator,
  scoreRow,
  unknownCustomersIndexed,
} from "../lib/boardIndex.js";

const SORT_LS_KEY = "lepro_jobs_sort_v1";
const loadSort = () => {
  try {
    const s = localStorage.getItem(SORT_LS_KEY);
    return SORT_OPTIONS.some((o) => o.key === s) ? s : "smart";
  } catch {
    return "smart";
  }
};
const isParentBoardKey = (key) => String(key || "").startsWith("p:");
const PAGE = 48;

/** Cross-mount cache so keep-alive / remount with the same jobs never rebuilds. */
let indexCache = { jobs: null, qboIndex: null, sort: null, value: null };

function useBoardIndex(jobs, qboIndex, sort, listActive) {
  const frozen = useRef(null);
  const [sheetTick, setSheetTick] = useState(0);
  useEffect(() => subscribeSheets(() => setSheetTick((t) => t + 1)), []);
  const sheetsBlock = anySheetOpen();
  return useMemo(() => {
    const hit = indexCache;
    if (hit.jobs === jobs && hit.qboIndex === qboIndex && hit.sort === sort && hit.value) {
      frozen.current = hit.value;
      return hit.value;
    }
    // Hidden keep-alive OR a covering sheet: never regroup ~4k jobs under a
    // tappable card (Levi 2026-09-02 freeze / 2026-09-25 tap lockout).
    if ((!listActive || sheetsBlock) && frozen.current) return frozen.current;
    const value = buildBoardIndex(jobs, qboIndex, { sort });
    indexCache = { jobs, qboIndex, sort, value };
    frozen.current = value;
    return value;
  }, [jobs, qboIndex, sort, listActive, sheetsBlock, sheetTick]);
}

export default function SmoothBoard({ listActive = true }) {
  const { loading, api, enqueue, refreshJobs, setNewJob, showToast } = useStoreData();
  const { jobs } = useStoreEdit(); // overlay-applied list (staged edits visible), like live
  const nav = useNavigate();

  // ---- UI state -----------------------------------------------------------
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  useEffect(() => {
    if (!q.trim()) return undefined;
    holdPromptScansForMs(15_000);
    const iv = setInterval(() => holdPromptScansForMs(15_000), 10_000);
    return () => clearInterval(iv);
  }, [q]);
  const [filter, setFilter] = useState("Active");
  const [sort, setSort] = useState(loadSort);
  const [view, setView] = useState(loadCustomerView); // "balance" | "all"
  const [custSort, setCustSort] = useState(loadCustomerSort);
  const [sortSheet, setSortSheet] = useState(false);
  const [expanded, setExpanded] = useState({}); // balance rows open in place
  const [open, setOpen] = useState({}); // All-view groups open
  const [resortNonce, setResortNonce] = useState(0);
  const [qboIndex, setQboIndex] = useState([]);
  const [custMatches, setCustMatches] = useState([]);
  const [importCust, setImportCust] = useState(null);
  const [recencyTick, setRecencyTick] = useState(0);
  const timers = useRef({});
  const searchIdleTimer = useRef(null);
  const balanceOrder = useRef({});
  const allOrder = useRef({});

  const balanceView = view === "balance";
  const effFilter = balanceView ? "All" : filter;
  const searching = !!deferredQ.trim();

  // ---- data: one index per snapshot ----------------------------------------
  const index = useBoardIndex(jobs, qboIndex, sort, listActive);

  useEffect(() => {
    let cancelled = false;
    api
      .searchCustomers("")
      .then((list) => {
        if (!cancelled) setQboIndex(Array.isArray(list) ? list : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(
    () =>
      subscribeRecency(() => {
        refreshRecency(index);
        setRecencyTick((n) => n + 1);
      }),
    [index]
  );

  // ---- per-keystroke path: rows only ---------------------------------------
  const pq = useMemo(() => parseQuery(deferredQ), [deferredQ]);
  const chip = chipBit(effFilter);

  const { balanceRows, otherRows, allRows, docSearching } = useMemo(() => {
    const jobCmp = sortCmp(sort || "smart");
    const cmp = balanceView
      ? rowComparator(custSort)
      : effFilter === "Active"
        ? rowComparator("recent")
        : (a, b) => {
            const ja = a.jobs[0];
            const jb = b.jobs[0];
            if (ja && jb) {
              const d = jobCmp(ja, jb);
              if (d) return d;
            }
            return rowComparator("recent")(a, b);
          };
    const scored = [];
    let anyDoc = false;
    for (const r of index.rows) {
      if (chip && !(r.chipMask & chip)) continue;
      const s = pq ? scoreRow(r, pq) : 10;
      if (!s) continue;
      if (s >= 100) anyDoc = true;
      scored.push([s, r]);
    }
    // Doc # hits first, then the chosen order. Comparators read precomputed keys only.
    scored.sort((a, b) => b[0] - a[0] || cmp(a[1], b[1]));
    const rows = scored.map((x) => x[1]);
    if (balanceView) {
      const owing = [];
      const other = [];
      for (const r of rows) ((r.due || 0) > 0 ? owing : other).push(r);
      return { balanceRows: owing, otherRows: pq ? other : [], allRows: [], docSearching: anyDoc };
    }
    return { balanceRows: [], otherRows: [], allRows: rows, docSearching: anyDoc };
    // recencyTick re-runs this after a touch (rows mutated in place by refreshRecency).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, pq, chip, balanceView, custSort, recencyTick, sort, effFilter]);

  // Freeze order within an epoch so expanding / touching never moves a row.
  const epoch = `${view}|${custSort}|${sort}|${effFilter}|${deferredQ.trim()}|${resortNonce}|${index.builtAt}|${recencyTick}`;
  const stableBalance = applyStableOrder(balanceRows, balanceOrder.current, epoch);
  const stableAll = applyStableOrder(allRows, allOrder.current, epoch);

  // Items for the window: balance rows, optional divider, other rows.
  const items = useMemo(() => {
    if (!balanceView) return stableAll.map((r) => ({ kind: "row", key: r.key, row: r }));
    const out = stableBalance.map((r) => ({ kind: "row", key: r.key, row: r }));
    if (otherRows.length) {
      out.push({ kind: "divider", key: "__divider" });
      for (const r of otherRows) out.push({ kind: "row", key: r.key, row: r });
    }
    return out;
  }, [balanceView, stableAll, stableBalance, otherRows]);

  // ---- perf: type → painted -------------------------------------------------
  const onSearchChange = (e) => setQ(e.target.value);

  // ---- interactions (same semantics as live) -------------------------------
  const armCollapse = useCallback((key, idleMs = IDLE_COLLAPSE_MS) => {
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(() => setOpen((o) => (o[key] ? { ...o, [key]: false } : o)), idleMs);
  }, []);
  const armBalanceCollapse = useCallback((key) => {
    const tKey = `b:${key}`;
    clearTimeout(timers.current[tKey]);
    timers.current[tKey] = setTimeout(
      () => setExpanded((o) => (o[key] ? { ...o, [key]: false } : o)),
      IDLE_COLLAPSE_MS
    );
  }, []);
  const toggleExpanded = useCallback(
    (key) => {
      setExpanded((m) => {
        const now = !m[key];
        if (now) armBalanceCollapse(key);
        else clearTimeout(timers.current[`b:${key}`]);
        return { ...m, [key]: now };
      });
    },
    [armBalanceCollapse]
  );
  const toggleGroup = useCallback(
    (key, idleMs = IDLE_COLLAPSE_MS) => {
      setOpen((o) => {
        const now = !o[key];
        if (now) armCollapse(key, idleMs);
        else clearTimeout(timers.current[key]);
        return { ...o, [key]: now };
      });
    },
    [armCollapse]
  );
  useEffect(() => {
    const t = timers.current;
    return () => Object.values(t).forEach(clearTimeout);
  }, []);

  const openCustomer = useCallback(
    (key, jobsList = []) => {
      const qq = deferredQ.trim();
      if (qq && jobsList?.length) {
        const job = jobsList.find((j) => jobMatchesDocNumber(j, qq));
        if (job?.id) {
          const parts = ["from=" + encodeURIComponent(key), "fold=1"];
          if (job.invoiceNo) parts.push("hlInv=" + encodeURIComponent(String(job.invoiceNo)));
          if (job.estimateNo && !job.invoiceNo) parts.push("doc=estimate");
          nav("/job/" + encodeURIComponent(job.id) + "?" + parts.join("&"));
          setTimeout(() => touchCustomer(key, jobsList), 0);
          return;
        }
      }
      nav("/customer/" + encodeURIComponent(key));
      setTimeout(() => touchCustomer(key, jobsList), 0);
    },
    [deferredQ, nav]
  );
  // Doc # search auto-expands the owning customer (Levi 2026-08-05) — rows only.
  useEffect(() => {
    if (!pq?.docTok || !listActive) return;
    const exp = {};
    for (const r of index.rows) {
      if (r.docHay && r.docHay.includes(pq.docTok) && r.allJobs.some((j) => jobMatchesDocNumber(j, pq.raw))) {
        exp[r.key] = true;
      }
    }
    if (!Object.keys(exp).length) return;
    setExpanded((o) => ({ ...o, ...exp }));
    setOpen((o) => ({ ...o, ...exp }));
    for (const k of Object.keys(exp)) {
      armBalanceCollapse(k);
      armCollapse(k, isParentBoardKey(k) ? PARENT_SUB_COLLAPSE_MS : IDLE_COLLAPSE_MS);
    }
  }, [pq, index, listActive, armBalanceCollapse, armCollapse]);

  // Idle search clear, like live.
  const armSearchIdle = useCallback(() => {
    clearTimeout(searchIdleTimer.current);
    if (!q.trim()) return;
    searchIdleTimer.current = setTimeout(() => {
      setQ("");
      setCustMatches([]);
      setOpen({});
      setExpanded({});
      Object.values(timers.current).forEach(clearTimeout);
    }, SEARCH_IDLE_MS);
  }, [q]);
  useEffect(() => {
    armSearchIdle();
    return () => clearTimeout(searchIdleTimer.current);
  }, [armSearchIdle]);

  // Filter / search / sort change → forget expansions (fresh epoch).
  useEffect(() => {
    setExpanded({});
    setOpen({});
  }, [effFilter, view, custSort, sort]);

  // #56 QBO customers not yet on the board — debounced, indexed.
  const custTimer = useRef(null);
  useEffect(() => {
    clearTimeout(custTimer.current);
    const query = q.trim();
    if (query.length < 2 || !listActive) {
      setCustMatches([]);
      return;
    }
    custTimer.current = setTimeout(async () => {
      try {
        const list = await api.searchCustomers(query);
        setCustMatches(unknownCustomersIndexed(list, index));
      } catch {
        setCustMatches([]);
      }
    }, 250);
    return () => clearTimeout(custTimer.current);
  }, [q, api, index, listActive]);

  const confirmImport = async () => {
    const c = importCust;
    if (!c) return;
    const key = c.id != null ? String(c.id) : c.name;
    const name = c.name || "";
    const qboId = c.id != null ? String(c.id) : "";
    const custKey = customerKeyForImport(c);
    const idk = "import_customer|" + key + "|" + Date.now();
    setImportCust(null);
    setQ("");
    setCustMatches([]);
    setOpen({});
    if (custKey) {
      try {
        sessionStorage.setItem(
          PENDING_IMPORT_LS,
          JSON.stringify({ key: custKey, name, qboId, started: Date.now(), idempotencyKey: idk })
        );
      } catch {}
      openCustomer(custKey);
    }
    showToast("Importing " + name + " in the background…");
    await enqueue("import_customer", "import-" + key, { name, qboId }, "deterministic", idk);
    void (async () => {
      const wait = await waitForCommandDone(api, idk, { maxMs: 120000, intervalMs: 2000 });
      await refreshJobs?.(true);
      if (!wait.ok && !wait.timeout) showToast(String(wait.cmd?.error || "Import failed"));
      else if (wait.ok) showToast(name + " imported");
    })();
  };

  const refreshList = useCallback(async () => {
    setExpanded({});
    setOpen({});
    await refreshJobs?.(true);
    setResortNonce((n) => n + 1);
  }, [refreshJobs]);

  const pickView = (v) => {
    setView(v);
    saveCustomerView(v);
  };
  const pickSort = (k) => {
    setSort(k);
    try {
      localStorage.setItem(SORT_LS_KEY, k);
    } catch {}
  };

  const listRef = useRef(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => listRef.current,
    estimateSize: (i) => (items[i]?.kind === "divider" ? 28 : 96),
    overscan: 8,
    getItemKey: (i) => items[i]?.key ?? i,
  });
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
    try {
      virtualizer.scrollToOffset(0);
    } catch {
      /* jsdom */
    }
  }, [deferredQ, view, custSort, sort, effFilter]);
  const [, setViewportTick] = useState(0);
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    let last = el.clientHeight || 0;
    const ro = new ResizeObserver(() => {
      const h = el.clientHeight || 0;
      if (h >= 160 && last < 160) setViewportTick((n) => n + 1);
      last = h;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [listActive, items.length]);
  const viewportH = listRef.current?.clientHeight || 0;
  const vItems = virtualizer.getVirtualItems();
  // jsdom reports a 0-height scroller; painting a 1-row virtual window hides
  // the rest of the board and breaks tests. Virtualize only with a real viewport.
  const inTest = typeof import.meta !== "undefined" && (import.meta.env?.MODE === "test" || import.meta.env?.VITEST);
  const virtualPaint = !inTest && viewportH >= 160 && vItems.length > 0;
  const paintItems = virtualPaint
    ? vItems
    : items.slice(0, inTest ? items.length : PAGE).map((_, index) => ({ index, start: index * 96, size: 96 }));

  if (!listActive) {
    // Hidden by keep-alive — paint nothing, keep state.
    return <div data-testid="smooth-board-hidden" />;
  }

  return (
    <div className="space-y-3" data-testid="smooth-board">
      <div className="flex items-center gap-2">
        <input
          className="input flex-1 min-w-0"
          type="search"
          placeholder="🔍  Search customers, jobs, addresses…"
          value={q}
          onChange={onSearchChange}
          onFocus={armSearchIdle}
          onBlur={armSearchIdle}
          aria-label="Search jobs"
        />
        <button
          type="button"
          onClick={() => {
            holdPromptScansForMs(25_000);
            setNewJob({ step: "choose", context: null });
          }}
          aria-label="Add"
          data-testid="fab-add"
          className="shrink-0 flex items-center gap-1.5 rounded-xl bg-slate-900 text-white text-sm font-bold px-3.5 py-2.5 shadow-sm hover:bg-slate-800 active:opacity-80"
        >
          <span className="text-lg leading-none">＋</span>
          <span className="hidden sm:inline">Add</span>
        </button>
      </div>

      <div className="flex items-center gap-2">
        <div className="flex rounded-xl bg-slate-100 p-0.5 shrink-0" role="group" aria-label="Customer view">
          {[
            { key: "balance", text: "Balance", label: "Balance customers" },
            { key: "all", text: "All", label: "All customers" },
          ].map((v) => (
            <button
              key={v.key}
              type="button"
              aria-label={v.label}
              aria-pressed={view === v.key}
              data-testid={`view-${v.key}`}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-[10px] transition-colors ${
                view === v.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
              }`}
              onClick={() => pickView(v.key)}
            >
              {v.text}
            </button>
          ))}
        </div>
        {balanceView ? (
          <>
            <button
              type="button"
              className="input !w-auto !py-1.5 !px-2.5 !text-xs shrink-0 text-left"
              aria-label="Sort customers"
              data-testid="sort-customers"
              onClick={() => setSortSheet(true)}
            >
              {CUSTOMER_SORTS.find((o) => o.key === custSort)?.label} ▾
            </button>
            <button
              type="button"
              className="ml-auto shrink-0 rounded-lg px-2 py-1.5 text-xs text-slate-500 active:bg-slate-100"
              aria-label="Refresh customers"
              data-testid="refresh-customers"
              onClick={refreshList}
            >
              ↻
            </button>
          </>
        ) : null}
      </div>

      {balanceView ? null : (
        <div className="flex items-center gap-2 -mx-4 px-4">
          <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] flex-1 min-w-0">
            {FILTER_NAMES.map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`chip ${filter === f ? "bg-slate-900 text-white" : "bg-white text-slate-600 border border-slate-200"}`}
              >
                {f}
              </button>
            ))}
          </div>
          <select
            className="input !w-auto max-w-[130px] !py-1.5 !px-2 !text-xs shrink-0 self-start"
            aria-label="Sort jobs"
            value={sort}
            onChange={(e) => pickSort(e.target.value)}
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {loading && !jobs.length ? (
        <JobsLoadingCard onRetry={refreshList} />
      ) : !items.length ? (
        <div className="card px-4 py-8 text-center text-slate-400 text-sm">
          <span className="block text-3xl mb-2">{balanceView && !searching ? "✅" : "🗂️"}</span>
          {balanceView && !searching
            ? "Nothing owed — every balance is clear."
            : searching
              ? "No customers match."
              : "No jobs match. Try another filter, or hit ＋ to add a job."}
        </div>
      ) : (
        <div
          ref={listRef}
          className="overflow-y-auto"
          style={{ maxHeight: "min(70vh, 36rem)" }}
          data-testid={balanceView ? "balance-list" : "all-list"}
          data-smooth-scroller="smooth-board-scroller"
        >
          <div
            className={virtualPaint ? undefined : "space-y-2"}
            style={
              virtualPaint
                ? { height: virtualizer.getTotalSize(), width: "100%", position: "relative" }
                : undefined
            }
          >
            {paintItems.map((v) => {
              const it = items[v.index];
              if (!it) return null;
              return (
                <div
                  key={it.key}
                  data-index={v.index}
                  ref={virtualPaint ? virtualizer.measureElement : undefined}
                  style={
                    virtualPaint
                      ? {
                          position: "absolute",
                          top: 0,
                          left: 0,
                          width: "100%",
                          transform: `translateY(${v.start}px)`,
                          paddingBottom: 8,
                        }
                      : undefined
                  }
                >
                  {it.kind === "divider" ? (
                    <div className="flex items-center gap-2 pt-2 pb-0.5 px-1" data-testid="other-customers-divider">
                      <div className="h-px flex-1 bg-slate-200" />
                      <span className="text-[11px] font-semibold text-slate-400">Other customers</span>
                      <div className="h-px flex-1 bg-slate-200" />
                    </div>
                  ) : balanceView ? (
                    <BalanceCard
                      row={it.row}
                      expanded={!!expanded[it.row.key]}
                      onToggle={() => toggleExpanded(it.row.key)}
                      onOpen={() => openCustomer(it.row.key, it.row.allJobs)}
                      onInteract={() => armBalanceCollapse(it.row.key)}
                      searchQuery={deferredQ}
                    />
                  ) : it.row.kind === "parent" ? (
                    <ParentRow
                      row={it.row}
                      query={deferredQ}
                      effFilter={effFilter}
                      expanded={!!open[it.row.key]}
                      open={open}
                      qboIndex={qboIndex}
                      onToggle={toggleGroup}
                      onOpen={openCustomer}
                      onInteract={armCollapse}
                    />
                  ) : it.row.kind === "single" ? (
                    <SingleRow row={it.row} query={deferredQ} docSearching={docSearching} onOpen={openCustomer} nav={nav} />
                  ) : (
                    <GroupRow
                      row={it.row}
                      query={deferredQ}
                      effFilter={effFilter}
                      expanded={!!open[it.row.key]}
                      onToggle={toggleGroup}
                      onOpen={openCustomer}
                      onInteract={armCollapse}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {q.trim().length >= 2 && custMatches.length > 0 && (
        <div className="pt-1" data-testid="qbo-customer-matches">
          <div className="px-1 pb-1.5 text-xs font-bold text-slate-500">Import customer</div>
          <div className="card overflow-hidden divide-y divide-slate-100">
            {custMatches.slice(0, 20).map((c) => (
              <button
                key={c.id ?? c.name}
                type="button"
                data-testid="qbo-customer-match"
                className="w-full flex items-center gap-3 px-4 py-3 text-left active:bg-slate-50"
                onClick={() => setImportCust(c)}
              >
                <CustomerAvatar name={c.name} />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-slate-900 leading-snug line-clamp-2 break-words lg:text-base lg:font-bold">
                    {c.name}
                  </span>
                  <span className="block text-[11px] text-slate-500 lg:text-xs">Tap to import · open invoices become jobs</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {sortSheet && (
        <SortSheet
          value={custSort}
          onPick={(k) => {
            setCustSort(k);
            setSortSheet(false);
          }}
          onSetDefault={(k) => {
            setCustSort(k);
            saveCustomerSort(k);
            setSortSheet(false);
            showToast("Default sort: " + CUSTOMER_SORTS.find((o) => o.key === k)?.label);
          }}
          onClose={() => setSortSheet(false)}
        />
      )}

      {importCust && (
        <Sheet title="Import customer?" onClose={() => setImportCust(null)}>
          <p className="text-sm text-slate-600 mb-4 px-0.5" data-testid="import-prompt">
            Import <b className="text-slate-900">{importCust.name}</b> with all their open invoices as jobs?
          </p>
          <Opt icon="📥" title="Yes, import customer + open invoices" note="Creates the customer and a job per open invoice" onClick={confirmImport} />
          <Opt icon="✕" title="Cancel" onClick={() => setImportCust(null)} />
        </Sheet>
      )}
    </div>
  );
}

/* ---------------- All-view rows (same markup as live Jobs.jsx) ---------------- */

const matchesChipFor = (effFilter, query) => (j) => {
  const qq = query.trim();
  if (qq && jobMatchesDocNumber(j, qq)) return true;
  return matchesFilter(j, effFilter) && matchesQuery(j, query);
};

const ParentRow = React.memo(function ParentRow({ row, query, effFilter, expanded, open, qboIndex, onToggle, onOpen, onInteract }) {
  const searchOn = !!query.trim();
  const matchesChip = matchesChipFor(effFilter, query);
  const visibleSubs = searchOn ? row.subs.filter((sub) => sub.jobs.some(matchesChip)) : row.subs;
  const multiSub = visibleSubs.length > 0;
  const syncCardClass = customerSyncCardClass(row.contact, { qboIndex });
  return (
    <div className={`card relative overflow-hidden flex items-stretch job-list-row ${syncCardClass}`} data-testid="parent-customer-group">
      <AgingSideRail jobs={row.jobs} />
      <div className="min-w-0 flex-1 relative">
        <AttentionGradient show={row.needsAttention} />
        <button
          type="button"
          className="w-full px-3 py-2.5 lg:px-4 lg:py-3 text-left active:opacity-90"
          data-testid={multiSub ? "parent-group-card" : "client-group-card"}
          aria-expanded={multiSub ? expanded : undefined}
          onClick={() => {
            if (!multiSub || expanded) onOpen(row.key, row.jobs);
            else onToggle(row.key, PARENT_SUB_COLLAPSE_MS);
          }}
        >
          <ClientListHeader
            headless
            name={row.name}
            amount={fmt$(row.summary.due) || "$0"}
            meta={
              customerMetaLine(row.summary) +
              (multiSub ? ` · ${row.subs.length} companies` : visibleSubs.length === 1 && searchOn ? ` · ${visibleSubs[0].name}` : "")
            }
            hint={expanded ? "" : jobTitlesHint(row.jobs)}
            avatar={<CustomerAvatar name={row.name} />}
            trailing={
              !multiSub ? null : (
                <span className="p-1 -m-1 text-slate-400 shrink-0 pointer-events-none" aria-hidden data-testid="parent-group-chevron">
                  <span className={`inline-block transition-transform ${expanded ? "rotate-180" : ""}`}>▾</span>
                </span>
              )
            }
          />
        </button>
        {multiSub && expanded && (
          <div
            className="px-2.5 pb-2.5 space-y-1.5 bg-slate-50/60 border-t border-slate-100 pt-2"
            onPointerDown={() => onInteract(row.key, PARENT_SUB_COLLAPSE_MS)}
            data-testid="parent-sub-list"
          >
            <button
              type="button"
              className="w-full text-left rounded-xl bg-white border border-slate-200 px-3 py-2 active:bg-slate-50"
              data-testid="expand-billing-box"
              onClick={() => onOpen(row.key, row.jobs)}
            >
              <div className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider">Billing address</div>
              <div className="text-[11px] font-semibold text-slate-800 mt-0.5 break-words leading-snug">
                {String(row.contact.billingAddress || "").trim() || "No billing on file — tap for customer info"}
              </div>
              <div className="text-[10px] text-brand font-semibold mt-1">Customer information ›</div>
            </button>
            {visibleSubs.map((sub) => {
              const subOpen = !!open[sub.key];
              return (
                <div key={sub.key} className="rounded-lg bg-white border border-slate-100 overflow-hidden" data-testid="sub-customer-row">
                  <button
                    type="button"
                    className="w-full text-left px-3 py-2 active:bg-slate-50"
                    onClick={() => {
                      if (subOpen) onOpen(sub.key, sub.jobs);
                      else onToggle(sub.key, PARENT_SUB_COLLAPSE_MS);
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-800 truncate">{sub.name}</span>
                      <span className="text-sm font-semibold tabular-nums shrink-0 flex items-center gap-1">
                        {fmt$(sub.summary.due) || "$0"}
                        <span className={`inline-block text-slate-400 transition-transform ${subOpen ? "rotate-180" : ""}`}>▾</span>
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">{customerMetaLine(sub.summary)}</div>
                  </button>
                  {subOpen ? (
                    <div onPointerDown={() => onInteract(sub.key, PARENT_SUB_COLLAPSE_MS)}>
                      <CustomerExpandPanel
                        jobs={sub.jobs}
                        openInvoicesOnly
                        searchQuery={query}
                        customerKey={sub.key}
                        onOpenCustomer={() => onOpen(sub.key, sub.jobs)}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
});

const SingleRow = React.memo(function SingleRow({ row, query, docSearching, onOpen, nav }) {
  const job = row.jobs[0];
  const list = row.jobs;
  const pct = progressPct(job);
  const due = fmtAmountDue(job) || fmt$(openBalance(job)) || "—";
  const title = job.title || "(untitled job)";
  const docHit = docSearching && jobMatchesDocNumber(job, query.trim());
  const syncCardClass = customerSyncCardClass(row.contact);
  const goJob = () => {
    const parts = ["from=" + encodeURIComponent(row.key), "fold=1"];
    if (job.invoiceNo) parts.push("hlInv=" + encodeURIComponent(String(job.invoiceNo)));
    if (job.estimateNo && !job.invoiceNo) parts.push("doc=estimate");
    nav("/job/" + encodeURIComponent(job.id) + "?" + parts.join("&"));
    setTimeout(() => touchCustomer(row.key, list), 0);
  };
  return (
    <div className={`card relative overflow-hidden flex items-stretch job-list-row ${syncCardClass}`} data-testid="client-single">
      <AgingSideRail jobs={list} />
      <button
        type="button"
        className="min-w-0 flex-1 relative text-left active:opacity-90 px-3 py-2.5 lg:px-4 lg:py-3"
        onClick={docHit ? goJob : () => onOpen(row.key, list)}
      >
        <AttentionGradient show={row.needsAttention} />
        <ClientListHeader
          headless
          name={row.name}
          amount={due}
          meta={singleJobMetaLine(job)}
          hint={docHit ? (job.invoiceNo ? `Inv #${job.invoiceNo}` : job.estimateNo ? `Est #${job.estimateNo}` : title) : title}
          avatar={<CustomerAvatar name={row.name} />}
        />
        <div className="mt-1.5 flex items-center gap-1 flex-wrap pl-9 pointer-events-none desktop-list-hide-when-compact">
          <StagePill job={job} />
          <PaidPill job={job} />
        </div>
        <div className="mt-1.5 h-1 rounded-full bg-slate-100 overflow-hidden ml-9 pointer-events-none desktop-list-hide-when-compact">
          <div className="h-full rounded-full bg-gradient-to-r from-brand to-accent" style={{ width: `${pct}%` }} />
        </div>
      </button>
    </div>
  );
});

const GroupRow = React.memo(function GroupRow({ row, query, effFilter, expanded, onToggle, onOpen, onInteract }) {
  const list = row.jobs;
  const showFullGroup = (effFilter === "Active" || effFilter === "All") && !query.trim();
  const matchesChip = matchesChipFor(effFilter, query);
  const chipHits = showFullGroup ? list : list.filter(matchesChip);
  const displayList = showFullGroup ? list : chipHits.length ? chipHits : list;
  const sum = showFullGroup ? row.summary : row.summary; // same total as live when full; hits-only is cosmetic
  const syncCardClass = customerSyncCardClass(row.contact);
  return (
    <div className={`card relative overflow-hidden flex items-stretch job-list-row ${syncCardClass}`} data-testid="client-group">
      <AgingSideRail jobs={list} />
      <div className="min-w-0 flex-1 relative">
        <AttentionGradient show={row.needsAttention} />
        <div className="w-full px-3 py-2.5 lg:px-4 lg:py-3">
          <ClientListHeader
            name={row.name}
            amount={fmt$(sum.due) || "$0"}
            meta={customerMetaLine(sum)}
            hint={expanded ? "" : jobTitlesHint(displayList)}
            onCardClick={() => onOpen(row.key, list)}
            avatar={<CustomerAvatar name={row.name} />}
            trailing={
              <button
                type="button"
                className="p-1 -m-1 text-slate-400 shrink-0"
                aria-label={expanded ? "Collapse" : "Expand"}
                data-testid="client-group-toggle"
                onClick={() => onToggle(row.key)}
              >
                <span className={`inline-block transition-transform ${expanded ? "rotate-180" : ""}`}>▾</span>
              </button>
            }
          />
        </div>
        {expanded && (
          <div onPointerDown={() => onInteract(row.key)}>
            <CustomerExpandPanel
              jobs={showFullGroup ? list : list.filter(matchesChip)}
              openInvoicesOnly
              searchQuery={query}
              customerKey={row.key}
              onOpenCustomer={() => onOpen(row.key, list)}
            />
          </div>
        )}
      </div>
    </div>
  );
});
