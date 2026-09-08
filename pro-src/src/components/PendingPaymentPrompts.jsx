// Login notices for customer pay-page check photos (and bank Zelle alerts).
// Levi: see picture → zoom → Autofill → correct → Approve → stages payment on the job.
import React, {
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useStore, useStoreData } from "../state/store.jsx";
import { appendPayment, normalizePayments, removePayment } from "../lib/payments.js";
import { analyzePaymentImage, compressImageForVision, fileToBase64 } from "../lib/paymentVision.js";
import {
  hasStrongPaymentAutofill,
  hasUsefulPaymentAutofill,
  paymentAutofillPatch,
} from "../lib/paymentAutofill.js";
import { buildPaymentVisionLearningEntry } from "../lib/paymentVisionLearning.js";
import { getDepositBanks } from "../lib/chatPayment.js";
import { fmt$, todayStr } from "../lib/format.js";
import {
  collectPending,
  isOpenPaymentNotice,
} from "../lib/pendingPaymentsCollect.js";
import { rankJobsForPaymentAsync } from "../lib/paymentJobRank.js";
import { holdPromptScansForMs } from "../lib/promptScanner.js";
import { nameQueryMatches } from "../lib/nameAliases.js";
import { normalizeCustomer, isVoidCustomerName } from "../lib/customers.js";
import { hapticTap } from "../lib/tapFeedback.js";
import PaymentImageZoom from "./PaymentImageZoom.jsx";
import DismissSnoozePanel from "./DismissSnoozePanel.jsx";
import { Fld } from "./Sheet.jsx";
import { isSuggestionSnoozed, snoozeSuggestion } from "../lib/dismissSnooze.js";
import {
  clearNotificationOpen,
  setNotificationBucket,
  subscribeNotificationOpen,
} from "../lib/notificationRail.js";

const IS_TEST = typeof process !== "undefined" && process.env && process.env.NODE_ENV === "test";
/** Stable empty rank result — new [] every memo pass retriggered setState and re-renders. */
const EMPTY_RANKED = [];

/** Snooze bucket for one payment notice — see lib/dismissSnooze.js. */
function paymentSnoozeKey(item) {
  return "payment:" + String(item?.id || "");
}

/**
 * Clear pendingZelle/Check on every job that still carries this notice id/conf.
 *
 * SNAPPY 2026-09-08 (Levi lockout): never walk ~4k jobs + patchJob on the click
 * that closes Ignore / Not now / Got it — that froze the whole sheet. Fast-path
 * the known jobId immediately; sweep the rest in idle chunks after paint.
 */
function clearNoticeFromAllJobs(jobs, item, patchJob) {
  if (!item || !patchJob) return;
  const conf = String(item.confirmationNumber || item.ref || item.checkNumber || "").trim();
  const nid = String(item.id || "").trim();
  const matches = (p) => {
    if (!p || typeof p !== "object") return false;
    const pConf = String(p.confirmationNumber || p.ref || p.checkNumber || "").trim();
    const pId = String(p.id || "").trim();
    return (nid && pId === nid) || (conf && pConf === conf);
  };
  // Always null the original jobId first (cheap, unblocks UI).
  if (item.jobId) {
    const key = item.kind === "zelle" ? "pendingZellePayment" : "pendingCheckPayment";
    patchJob(item.jobId, { [key]: null });
  }
  const list = Array.isArray(jobs) ? jobs : [];
  if (!list.length) return;
  const sweep = (from = 0) => {
    const end = Math.min(from + 48, list.length);
    for (let i = from; i < end; i++) {
      const j = list[i];
      if (!j || String(j.id) === String(item.jobId || "")) continue;
      for (const key of ["pendingZellePayment", "pendingCheckPayment"]) {
        if (matches(j?.[key])) patchJob(j.id, { [key]: null });
      }
    }
    if (end < list.length) {
      const schedule =
        typeof requestIdleCallback === "function"
          ? (fn) => requestIdleCallback(() => fn(), { timeout: 200 })
          : (fn) => setTimeout(fn, 0);
      schedule(() => sweep(end));
    }
  };
  const schedule =
    typeof requestIdleCallback === "function"
      ? (fn) => requestIdleCallback(() => fn(), { timeout: 120 })
      : (fn) => setTimeout(fn, 0);
  schedule(() => sweep(0));
}

export default function PendingPaymentPrompts() {
  const { jobs } = useStoreData();
  // saveAll (not syncNow): approve must persist payments + queue QuickBooks record.
  const {
    patchJob,
    showToast,
    saveAll,
    appendPaymentVisionFeedback,
    getPaymentVisionLearning,
    createJob,
    enqueue,
    api,
  } = useStore();
  const [systemItems, setSystemItems] = useState([]);
  const [current, setCurrent] = useState(null);
  const [amt, setAmt] = useState("");
  const [ref, setRef] = useState("");
  const [memo, setMemo] = useState("");
  const [dt, setDt] = useState(todayStr());
  const [deposit, setDeposit] = useState(() => getDepositBanks()[0]);
  const [busy, setBusy] = useState(false);
  const [autofillBusy, setAutofillBusy] = useState(false);
  const [autofillDone, setAutofillDone] = useState(false);
  const [autofillExtracted, setAutofillExtracted] = useState(null);
  const [snoozing, setSnoozing] = useState(false);
  /** When true, show full edit form even if notice was auto-applied (Levi Edit). */
  const [editMode, setEditMode] = useState(false);
  /** Session-local closed ids/confs so poll/save lag cannot re-show after Got it (Levi 2026-08-03). */
  const [closedKeys, setClosedKeys] = useState(() => new Set());
  /** Levi picks job for unmatched payments. */
  const [pickJobId, setPickJobId] = useState("");
  const [pickQuery, setPickQuery] = useState("");
  /** After Levi taps a match (or suggestion is already applied), collapse other suggestions (Levi 2026-08-05). */
  const [pickLocked, setPickLocked] = useState(true);
  /** QBO customers not yet on the jobs board (e.g. Yossi Sternberg). Levi 2026-09-01. */
  const [custMatches, setCustMatches] = useState([]);
  const [custSearchBusy, setCustSearchBusy] = useState(false);
  /** Focus search when he taps Change on suggested customer/invoice (Levi 2026-08-05). */
  const jobSearchRef = useRef(null);
  const jobPickerRef = useRef(null);
  const focusSearchAfterEdit = useRef(false);
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const depositBanks = useMemo(() => getDepositBanks(), []);

  const focusJobPicker = useCallback((opts = {}) => {
    const { clearPick = false, seedQuery = "", expandList = true } = opts;
    // Transition so the tap paints before the (deferred) 4k-job rank starts.
    startTransition(() => {
      setEditMode(true);
      if (clearPick) setPickJobId("");
      if (seedQuery != null && seedQuery !== "") setPickQuery(String(seedQuery));
      // Change → expand full list; row pick locks (Levi 2026-08-05).
      setPickLocked(!expandList);
      // Picker may not be mounted yet (auto-applied card) — focus after paint via effect.
      focusSearchAfterEdit.current = true;
    });
  }, []);

  useEffect(() => {
    if (!focusSearchAfterEdit.current) return;
    if (!editMode && !current) return;
    // Wait for job picker DOM after leaving auto-ack / opening Change.
    const t = setTimeout(() => {
      if (!focusSearchAfterEdit.current) return;
      focusSearchAfterEdit.current = false;
      try {
        jobPickerRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
        jobSearchRef.current?.focus?.();
        jobSearchRef.current?.select?.();
      } catch {
        /* ignore */
      }
    }, 50);
    return () => clearTimeout(t);
  }, [editMode, current?.id, pickJobId]);

  // New notice → lock list to the suggested/applied customer so leftovers disappear (Levi 2026-08-05).
  useEffect(() => {
    setPickLocked(true);
    setPickJobId("");
    setPickQuery("");
  }, [current?.id]);

  // Freeze fix V486/V487: hold global prompt scanners on mount AND while a
  // payment card is open so boot/dedupe/follow-up cannot steal Ignore/swipe.
  useEffect(() => {
    if (IS_TEST) return undefined;
    holdPromptScansForMs(20_000);
    return undefined;
  }, []);
  useEffect(() => {
    if (IS_TEST || !current) return undefined;
    holdPromptScansForMs(60_000);
    const iv = setInterval(() => holdPromptScansForMs(60_000), 45_000);
    return () => clearInterval(iv);
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const noticeKey = useCallback((p) => {
    if (!p) return "";
    const conf = String(p.confirmationNumber || p.ref || p.checkNumber || "").trim();
    return conf || String(p.id || "");
  }, []);

  // Load system queue (ov._pendingPayments) on boot + poll so bank/pay-page items appear without reload.
  useEffect(() => {
    if (IS_TEST) return;
    let cancelled = false;
    const load = async () => {
      try {
        const { default: api } = await import("../data/adapter.js");
        if (!api.getPendingPayments) return;
        const items = await api.getPendingPayments();
        if (!cancelled) setSystemItems(Array.isArray(items) ? items : []);
      } catch {
        /* optional */
      }
    };
    load();
    const iv = setInterval(load, 45_000);
    const onVis = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const queue = useMemo(() => {
    // Snooze stays pending on disk — hide until due (board-wide dismiss rule).
    const raw = collectPending(jobs, systemItems).filter(
      (p) => !isSuggestionSnoozed(paymentSnoozeKey(p))
    );
    if (!closedKeys.size) return raw;
    return raw.filter((p) => {
      const k = noticeKey(p);
      return !k || !closedKeys.has(k);
    });
  }, [jobs, systemItems, closedKeys, noticeKey]);

  // Park payments in the left Transaction input counter — never auto-popup
  // a full-screen blocker (Levi 2026-09-08 lockout).
  useEffect(() => {
    if (IS_TEST) return undefined;
    setNotificationBucket(
      "transaction",
      queue.map((p) => {
        const amt = String(p.amount || p.extracted?.amount || "").trim();
        const who = String(p.fromName || p.payer || p.customer || "").trim();
        const conf = String(p.confirmationNumber || p.ref || p.checkNumber || "").trim();
        return {
          id: String(p.id),
          title:
            p.kind === "zelle"
              ? amt
                ? `Zelle ${amt.startsWith("$") ? amt : "$" + amt}`
                : "Zelle payment"
              : amt
                ? `Check ${amt.startsWith("$") ? amt : "$" + amt}`
                : "Payment to match",
          subtitle: [who, conf].filter(Boolean).join(" · ") || "Where does it go?",
          meta: { kind: p.kind || "payment" },
        };
      })
    );
    return undefined;
  }, [queue]);

  // Open only when Levi taps an item in the left notification bar.
  useEffect(() => {
    if (IS_TEST) return undefined;
    return subscribeNotificationOpen((req) => {
      if (!req || req.bucket !== "transaction") return;
      const hit = queue.find((q) => String(q.id) === String(req.id));
      if (hit) setCurrent(hit);
      else {
        setCurrent(null);
        clearNotificationOpen();
      }
    });
  }, [queue]);

  useEffect(() => {
    // Keep current if still in queue; otherwise drop (rail stays the source of open).
    if (!current) return;
    if (queue.some((q) => q.id === current.id)) return;
    setCurrent(null);
    clearNotificationOpen();
  }, [queue]); // eslint-disable-line react-hooks/exhaustive-deps

  // Prefill fields when the card opens.
  useEffect(() => {
    if (!current) return;
    setAmt(String(current.amount || current.extracted?.amount || "").replace(/[$,*\s]/g, ""));
    setRef(String(current.checkNumber || current.confirmationNumber || current.ref || current.extracted?.checkNumber || current.extracted?.confirmationNumber || ""));
    setMemo(String(current.memo || current.extracted?.memo || ""));
    setDt(String(current.date || todayStr()).slice(0, 10));
    setAutofillExtracted(current.extracted || null);
    setAutofillDone(Boolean(current.extracted && hasStrongPaymentAutofill(current.extracted)));
    // A new notice always opens on the card, never on the snooze picker.
    setSnoozing(false);
    setEditMode(false);
    setPickJobId(current.jobId || "");
    // Do NOT seed pickQuery with payer name on open (Levi 2026-09-02 freeze).
    // Seeding forced pinnedOnly=false → full ~4k rank on every card paint while
    // Ignore/swipe died. Payer still flows to rank via opts.fromName; Change
    // can seed the search box when he taps it.
    setPickQuery("");
    // Unmatched: lock empty until Change/search — card chrome stays live.
    // Pre-matched: show only that row until he searches again.
    setPickLocked(true);
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearPending = useCallback(
    async (item, status) => {
      const k = noticeKey(item);
      if (k) setClosedKeys((prev) => new Set([...prev, k]));
      const now = Date.now();
      // Approve counts as done so reassignment + save cannot bounce back (Levi 2026-08-05 Sima).
      const done = status === "acked" || status === "dismissed" || status === "approved";
      const conf = String(item.confirmationNumber || item.ref || item.checkNumber || "").trim();
      // SNAPPY: never sync-sweep jobs on the dismiss click — schedule after paint.
      if (done) {
        const jobsSnap = Array.isArray(jobs) ? jobs : [];
        Promise.resolve().then(() => clearNoticeFromAllJobs(jobsSnap, item, patchJob));
      } else if (item.jobId) {
        const key = item.kind === "zelle" ? "pendingZellePayment" : "pendingCheckPayment";
        patchJob(item.jobId, {
          [key]: {
            ...(item.job?.[key] || item),
            status,
            resolvedAt: now,
          },
        });
      }
      // Prefer an acked/dismissed tombstone over pure drop so a raced full-ov write
      // that re-injects the old open item still loses on status when we re-save.
      const matches = (x) => {
        if (!x) return false;
        if (x.id && item.id && x.id === item.id) return true;
        if (conf && String(x.confirmationNumber || x.ref || "").trim() === conf) return true;
        return false;
      };
      const seal = (list) => {
        const out = [];
        let sealed = false;
        for (const x of list || []) {
          if (!x) continue;
          if (!matches(x)) {
            out.push(x);
            continue;
          }
          // Collapse duplicate confs into one sealed row.
          if (sealed) continue;
          out.push({
            ...x,
            status: done ? (status === "dismissed" ? "dismissed" : "acked") : status,
            ackedAt: done ? now : x.ackedAt || null,
            resolvedAt: now,
            autoApplied: false,
          });
          sealed = true;
        }
        if (done && !sealed) {
          out.push({
            id: item.id,
            kind: item.kind || "zelle",
            confirmationNumber: conf || item.confirmationNumber || "",
            ref: conf || item.ref || "",
            amount: item.amount,
            status: status === "dismissed" ? "dismissed" : "acked",
            ackedAt: now,
            resolvedAt: now,
            autoApplied: false,
            jobId: item.jobId || "",
            source: item.source || "",
          });
        }
        return out.slice(-40);
      };
      let sealedList = [];
      setSystemItems((prev) => {
        sealedList = seal(prev);
        // UI only keeps open notices; tombstones stay on disk.
        return sealedList.filter((x) => isOpenPaymentNotice(x));
      });
      // Persist in background — never block Got it / Dismiss / Approve (Levi 2026-09-01 lag).
      void (async () => {
        try {
          const { default: api } = await import("../data/adapter.js");
          let base = sealedList;
          try {
            const remote = await api.getPendingPayments?.();
            if (Array.isArray(remote)) base = seal(remote);
          } catch {
            /* use sealedList */
          }
          await api.savePendingPayments?.(base);
          setSystemItems(base.filter((x) => isOpenPaymentNotice(x)));
        } catch {
          /* optional — poll will reconcile */
        }
        if (done) void saveAll?.();
      })();
    },
    [patchJob, saveAll, noticeKey, jobs]
  );

  const tapFeedback = () => hapticTap(12);

  // When the typed name isn't on the jobs board, also search QuickBooks customers
  // (Yossi Sternberg had no open invoice yet — Levi 2026-09-01).
  useEffect(() => {
    if (IS_TEST) return undefined;
    const q = String(pickQuery || "").trim();
    if (q.length < 2 || pickLocked) {
      setCustMatches([]);
      setCustSearchBusy(false);
      return undefined;
    }
    let cancelled = false;
    setCustSearchBusy(true);
    const t = setTimeout(async () => {
      try {
        const list = (await api?.searchCustomers?.(q)) || [];
        if (cancelled) return;
        const boardNames = new Set(
          (jobsRef.current || [])
            .map((j) => normalizeCustomer(j.customer || j.customerName || j.businessName))
            .filter(Boolean)
        );
        const boardQbo = new Set(
          (jobsRef.current || [])
            .map((j) => String(j.qboCustomerId || "").trim())
            .filter(Boolean)
        );
        const out = [];
        for (const c of list) {
          if (!c || isVoidCustomerName(c.name || c.businessName)) continue;
          const id = String(c.id || c.qboCustomerId || "").trim();
          const name = String(c.name || c.businessName || "").trim();
          if (!name) continue;
          if (!nameQueryMatches(name, q) && !normalizeCustomer(name).includes(normalizeCustomer(q))) {
            // Keep strong QBO fuzzy hits even when alias map misses.
            if (!normalizeCustomer(name).includes(normalizeCustomer(q.split(/\s+/).pop() || ""))) continue;
          }
          if (id && boardQbo.has(id)) continue;
          if (boardNames.has(normalizeCustomer(name))) continue;
          out.push({
            id,
            name,
            businessName: c.businessName || name,
            personName: c.personName || "",
            email: c.email || "",
            phone: c.phone || "",
            billingAddress: c.billingAddress || c.addr || "",
          });
          if (out.length >= 8) break;
        }
        setCustMatches(out);
      } catch {
        if (!cancelled) setCustMatches([]);
      } finally {
        if (!cancelled) setCustSearchBusy(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [pickQuery, pickLocked, api]);

  const pickQboCustomer = useCallback(
    async (c) => {
      if (!c || busy) return;
      tapFeedback();
      const name = String(c.name || c.businessName || "").trim();
      const qboId = String(c.id || "").trim();
      // Prefer an existing board job for this QBO id / name (race with import).
      const existing =
        (jobs || []).find((j) => qboId && String(j.qboCustomerId || "") === qboId) ||
        (jobs || []).find((j) => normalizeCustomer(j.customer || j.businessName) === normalizeCustomer(name));
      if (existing) {
        setPickJobId(existing.id);
        setPickQuery(name);
        setPickLocked(true);
        setCustMatches([]);
        showToast("Matched " + name);
        return;
      }
      setBusy(true);
      try {
        const id = await createJob?.({
          customer: name,
          businessName: name,
          personName: c.personName || name,
          title: "Payment received",
          phone: c.phone || "",
          email: c.email || "",
          billingAddress: c.billingAddress || "",
          qboCustomerId: qboId,
          amount: amt || current?.amount || "",
          notes: "Opened from payment notice — no open invoice was on the board yet",
        });
        if (!id) {
          showToast("Could not open a job for " + name);
          return;
        }
        setPickJobId(id);
        setPickQuery(name);
        setPickLocked(true);
        setCustMatches([]);
        showToast(name + " — job ready; Approve to apply the payment");
        if (qboId && enqueue) {
          const idk = "import_customer|pay|" + qboId + "|" + Date.now();
          void enqueue("import_customer", "import-" + qboId, { name, qboId }, "deterministic", idk);
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, jobs, createJob, amt, current, showToast, enqueue]
  );

  const closeCard = useCallback(() => {
    setCurrent(null);
    setSnoozing(false);
    clearNotificationOpen();
  }, []);

  const onGotIt = () => {
    if (!current) return;
    tapFeedback();
    const item = current;
    closeCard();
    showToast("Got it — payment notice closed");
    // SNAPPY: close first; persist in background (was awaiting clearPending ~tens of sec).
    void clearPending(item, "acked");
  };

  const onDismiss = () => {
    if (!current) return;
    tapFeedback();
    const item = current;
    closeCard();
    showToast("Ignored — already handled / not dealing with it now");
    void clearPending(item, "dismissed");
  };

  // Board-wide rule: ✕ / "not now" parks the notice instead of dropping it.
  const onSnooze = (minutes) => {
    if (!current) return;
    snoozeSuggestion(paymentSnoozeKey(current), minutes);
    closeCard();
    showToast("OK — I'll bring this payment back up later");
  };

  const runAutofill = async () => {
    if (!current?.proofUrl && !current?.proofKey) {
      showToast("No check photo to read");
      return;
    }
    setAutofillBusy(true);
    try {
      const url = current.proofUrl || "";
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error("Could not load check photo");
      const blob = await res.blob();
      const file = new File([blob], current.fileName || "check.jpg", { type: blob.type || "image/jpeg" });
      // Prefer original bytes — canvas compress on tablets washes checks blank.
      const prepared = await compressImageForVision(file);
      const kindHint = current.kind === "zelle" ? "zelle" : "check";
      let learningEntries = [];
      try {
        learningEntries =
          (await Promise.race([
            getPaymentVisionLearning?.().then((x) => x || []),
            new Promise((resolve) => setTimeout(() => resolve([]), 1200)),
          ])) || [];
      } catch {
        learningEntries = [];
      }
      let { extracted } = await analyzePaymentImage(
        prepared.b64,
        prepared.mime || "image/jpeg",
        kindHint,
        file.name,
        { learningEntries }
      );
      if (!hasStrongPaymentAutofill(extracted) && prepared.usedCompress) {
        try {
          const origB64 = await fileToBase64(file);
          const retry = await analyzePaymentImage(origB64, file.type || "image/jpeg", kindHint, file.name, {
            learningEntries: [],
            _retriedClean: true,
          });
          if (hasStrongPaymentAutofill(retry?.extracted) || hasUsefulPaymentAutofill(retry?.extracted)) {
            extracted = retry.extracted;
          }
        } catch {
          /* keep first */
        }
      }
      setAutofillExtracted(extracted || null);
      if (!hasUsefulPaymentAutofill(extracted)) {
        showToast("Couldn't read amount or number yet — fill what it missed and Approve to train the reader");
        return;
      }
      const patch = paymentAutofillPatch(extracted);
      if (patch.amt) setAmt(patch.amt);
      if (patch.ref) setRef(patch.ref);
      if (patch.dt) setDt(patch.dt);
      if (patch.memo) setMemo(patch.memo);
      setAutofillDone(hasStrongPaymentAutofill(extracted));
      showToast("Fields filled from photo — fix anything wrong and Approve (trains the reader)");
    } catch (e) {
      const msg = String((e && e.message) || "");
      const short =
        /glitch|reach the check reader|Vision failed|502|422|xAI|API key/i.test(msg)
          ? "Check reader didn't respond — try Autofill again, or fill amount + number and Approve (that trains it)"
          : "Could not read photo — fill fields and Approve to train" + (msg ? ". " + msg : "");
      showToast(short);
    } finally {
      setAutofillBusy(false);
    }
  };

  // Deferred: ranking scores ALL ~4k jobs (string-blob + token loops per job).
  // Keyed on the live values, every keystroke in Amount/Memo/Search blocked the
  // input for the whole scan (perf hotfix 2026-08-12 — "recording payments is
  // laggy"). Deferred values keep typing instant; the list catches up on pause.
  //
  // SNAPPY 2026-09-01: do NOT rank the whole board when the card first opens.
  // Locked suggestion / Got-it ack only needs the one pinned row. Full rank
  // runs after Change / search, and only on idle so swipe stays live.
  const dAmt = useDeferredValue(amt);
  const dMemo = useDeferredValue(memo);
  const dPickQuery = useDeferredValue(pickQuery);
  const ackOnly =
    Boolean(current) &&
    !editMode &&
    (Boolean(current.autoApplied) || String(current.status || "") === "auto_applied");
  const pinnedOnly =
    Boolean(current) &&
    pickLocked &&
    !String(dPickQuery || "").trim() &&
    Boolean(String(pickJobId || current.jobId || "").trim());
  const syncCandidates = useMemo(() => {
    if (!current || ackOnly) return EMPTY_RANKED;
    const pinnedId = String(pickJobId || current.jobId || "").trim();
    if (pinnedOnly && pinnedId) {
      const pinned = (jobsRef.current || []).find((j) => String(j.id) === pinnedId);
      return pinned ? [{ job: pinned, score: 0 }] : EMPTY_RANKED;
    }
    // V486 (Claude+Codex): unmatched "Where does it go?" must NOT full-rank
    // ~4k jobs on first paint — that stole Ignore/swipe for 3–4 min.
    // Rank only after Change / typed search / unlocked list.
    const wantsFullRank =
      editMode ||
      Boolean(String(dPickQuery || "").trim()) ||
      (!pickLocked && !pinnedId);
    if (!wantsFullRank) return EMPTY_RANKED;
    return null; // full rank needed — schedule below
    // jobs intentionally omitted — pinned lookup uses jobsRef; live jobs
    // identity was restarting this memo on every board stream tick.
  }, [current, pickJobId, ackOnly, pinnedOnly, editMode, dPickQuery, pickLocked]);

  const [asyncCandidates, setAsyncCandidates] = useState(EMPTY_RANKED);
  const [rankBusy, setRankBusy] = useState(false);
  // Freeze the jobs list for ONE rank pass per card / search — do not depend on
  // live `jobs` identity. During first-load the board streams in and was
  // aborting+restarting a full scan for ~1 min (Levi 2026-09-02 freeze).
  const rankJobsSnapRef = useRef(null);
  const rankSnapKeyRef = useRef("");
  useEffect(() => {
    if (syncCandidates !== null) {
      setAsyncCandidates((prev) =>
        prev === syncCandidates || (syncCandidates.length === 0 && prev.length === 0)
          ? prev
          : syncCandidates
      );
      setRankBusy(false);
      return undefined;
    }
    if (!current) {
      setAsyncCandidates((prev) => (prev.length === 0 ? prev : EMPTY_RANKED));
      setRankBusy(false);
      rankJobsSnapRef.current = null;
      rankSnapKeyRef.current = "";
      return undefined;
    }
    const snapKey = `${current.id || ""}|${dPickQuery || ""}|${dAmt || ""}|${dMemo || ""}`;
    // Take a fresh snapshot only when the card/search inputs change — not when
    // the board refreshes underneath an open card.
    if (rankSnapKeyRef.current !== snapKey || !rankJobsSnapRef.current) {
      rankSnapKeyRef.current = snapKey;
      rankJobsSnapRef.current = Array.isArray(jobs) ? jobs : [];
    }
    const snapJobs = rankJobsSnapRef.current || [];
    let cancelled = false;
    const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
    // Rank busy only dims the list — card chrome / Ignore / swipe stay live.
    setRankBusy(true);
    const opts = {
      amount: dAmt || current.amount,
      memo: dMemo || current.memo,
      fromName: current.fromName || current.payer,
      query: dPickQuery,
    };
    const pin = (ranked) => {
      const pinnedId = String(pickJobId || current.jobId || "").trim();
      if (pinnedId && !ranked.some((x) => String(x.job.id) === pinnedId)) {
        const pinned = snapJobs.find((j) => String(j.id) === pinnedId);
        if (pinned) return [{ job: pinned, score: 0 }, ...ranked];
      }
      return ranked;
    };
    const start = () => {
      if (cancelled) return;
      void (async () => {
        let ranked = [];
        try {
          ranked = await rankJobsForPaymentAsync(snapJobs, opts, 12, {
            chunkSize: 32,
            signal: ac?.signal,
            onPartial: (partial) => {
              if (cancelled) return;
              startTransition(() => setAsyncCandidates(pin(partial)));
            },
          });
        } catch {
          // Never fall back to sync full-board rank (freeze landmine).
          if (cancelled) return;
          ranked = [];
        }
        if (cancelled) return;
        ranked = pin(ranked);
        startTransition(() => {
          setAsyncCandidates(ranked);
          setRankBusy(false);
        });
      })();
    };
    // Two frames so the card paints + touch handlers attach before ranking work.
    let idleId = 0;
    let t = 0;
    let raf = 0;
    if (typeof requestAnimationFrame === "function") {
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(() => {
          if (typeof requestIdleCallback === "function") {
            idleId = requestIdleCallback(start, { timeout: 400 });
          } else {
            t = setTimeout(start, 32);
          }
        });
      });
    } else if (typeof requestIdleCallback === "function") {
      idleId = requestIdleCallback(start, { timeout: 400 });
    } else {
      t = setTimeout(start, 32);
    }
    return () => {
      cancelled = true;
      try {
        ac?.abort();
      } catch {
        /* ignore */
      }
      if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
      if (idleId && typeof cancelIdleCallback === "function") cancelIdleCallback(idleId);
      if (t) clearTimeout(t);
    };
    // intentionally NOT depending on `jobs` — snapshot above freezes the board
    // for this pass so boot streaming cannot restart-storm the ranker.
  }, [syncCandidates, current, dAmt, dMemo, dPickQuery, pickJobId]); // eslint-disable-line react-hooks/exhaustive-deps

  const matchCandidates = syncCandidates !== null ? syncCandidates : asyncCandidates;

  const onApprove = async () => {
    if (!current) return;
    let job =
      (pickJobId && (jobs || []).find((j) => String(j.id) === String(pickJobId))) ||
      current.job ||
      (jobs || []).find((j) => String(j.id) === String(current.jobId));
    // Fall back: match invoice # when the system queue has no hard job id.
    if (!job && current.invoiceNo) {
      const inv = String(current.invoiceNo).trim();
      job = (jobs || []).find(
        (j) =>
          String(j.invoiceNo || "").trim() === inv ||
          String(j.estimateNo || "").trim() === inv
      );
    }
    if (!job) {
      showToast("Pick a customer / invoice first — search below");
      return;
    }
    const payAmt = parseFloat(String(amt).replace(/[$,]/g, "")) || 0;
    if (payAmt <= 0) {
      showToast("Enter the payment amount");
      return;
    }
    tapFeedback();
    const notice = current;
    const method = notice.kind === "zelle" ? "Zelle" : "Check";
    const payRef = String(ref || "").trim();
    // Close card immediately — heavy work continues in background (Levi 2026-09-01).
    setCurrent(null);
    setSnoozing(false);
    setBusy(false);

    // If suggestion pointed at the wrong job (auto-apply / weak match), pull that payment off first.
    const prevJobId = String(notice.jobId || notice.job?.id || "").trim();
    if (prevJobId && String(prevJobId) !== String(job.id)) {
      const prevJob =
        (jobs || []).find((j) => String(j.id) === prevJobId) || notice.job || null;
      if (prevJob) {
        const confs = new Set(
          [payRef, notice.confirmationNumber, notice.ref, notice.checkNumber]
            .map((x) => String(x || "").trim())
            .filter(Boolean)
        );
        const existing = normalizePayments(prevJob).find((p) => {
          const r = String(p.ref || p.confirmationNumber || p.checkNumber || "").trim();
          return r && confs.has(r);
        });
        if (existing?.id) {
          const cleared = removePayment(prevJob, existing.id, {
            reason: "Reassigned from payment notice",
          });
          const clearKey =
            method === "Zelle" ? "pendingZellePayment" : "pendingCheckPayment";
          patchJob(prevJob.id, { ...cleared, [clearKey]: null });
        } else {
          const clearKey =
            method === "Zelle" ? "pendingZellePayment" : "pendingCheckPayment";
          patchJob(prevJob.id, { [clearKey]: null });
        }
      }
    }
    // Train the reader from Levi's fixes — never block approve.
    void (async () => {
      try {
        const entry = buildPaymentVisionLearningEntry({
          kind: method === "Zelle" ? "zelle" : "check",
          extracted: autofillExtracted || notice.extracted || null,
          finalFields: {
            amount: payAmt,
            ref: payRef,
            date: dt,
            memo,
            invoiceNo: job.invoiceNo || notice.invoiceNo || "",
            payer: job.customer || notice.customer || "",
            openBalanceDefault: notice.amount || "",
          },
          jobId: job.id,
          invoiceNo: job.invoiceNo || notice.invoiceNo || "",
          proofName: notice.fileName || notice.proofKey || "",
        });
        if (entry) await appendPaymentVisionFeedback?.(entry);
      } catch {
        /* never block approve */
      }
    })();
    // Already on the chosen job from a correct auto-apply — don't double-book the same conf.
    const alreadyOnJob =
      payRef &&
      normalizePayments(job).some(
        (p) => String(p.ref || p.confirmationNumber || "").trim() === payRef
      );
    const noteBits = [
      method,
      payRef ? (method === "Check" ? `Check #${payRef}` : `ref ${payRef}`) : "",
      memo ? `memo ${memo}` : "",
      notice.proofKey ? `proof:${notice.proofKey}` : "",
      deposit ? `Deposit: ${deposit}` : "",
      "Approved from pay-page notice",
    ].filter(Boolean);
    const patch = alreadyOnJob
      ? {
          paid: job.paid,
          openBalance: job.openBalance,
        }
      : appendPayment(job, {
          amount: payAmt,
          method,
          ref: payRef,
          date: dt || todayStr(),
          note: noteBits.join(" · "),
          depositTo: deposit || undefined,
          paymentProofName: notice.fileName || notice.proofKey || undefined,
          paymentAutofilled: Boolean(autofillDone),
          zelleVerified: method === "Zelle" ? Boolean(payRef) : undefined,
        });
    const clearKey = method === "Zelle" ? "pendingZellePayment" : "pendingCheckPayment";
    // Clear pending field entirely — do not leave approved+autoApplied sticky (Sima bounce).
    patchJob(job.id, {
      ...patch,
      [clearKey]: null,
    });
    void clearPending(notice, "acked");
    void saveAll?.();
    showToast(
      patch.paid
        ? "Marked paid — QuickBooks catches up in the background"
        : `Partial payment approved (${fmt$(payAmt)}) — saved`
    );
  };

  // No body scroll lock / no covering-sheet registry — left dock must never
  // freeze the rest of the app (Levi 2026-09-08).

  if (IS_TEST || !current) return null;

  const job = current.job;
  // Always honor Levi's pick over the suggestion (suggestions can be wrong).
  const selectedJob =
    (pickJobId && (jobs || []).find((j) => String(j.id) === String(pickJobId))) ||
    job ||
    null;
  const isAutoApplied =
    Boolean(current.autoApplied) || String(current.status || "") === "auto_applied";
  const needsMatch =
    String(current.status || "") === "needs_match" ||
    (!current.invoiceNo && !current.customer) ||
    (!job && String(current.status || "") === "pending");
  // Suggestion always editable — show picker even when a job was pre-matched (Levi 2026-08-05).
  const showJobPicker = true;
  const showAckCard = isAutoApplied && !editMode;
  const title = showAckCard
    ? "Payment applied — confirm"
    : needsMatch || !selectedJob
      ? "A payment came in"
      : current.kind === "zelle"
        ? "Zelle payment received"
        : "Check photo from pay page";
  const inv = selectedJob?.invoiceNo || current.invoiceNo || "";
  const cust = selectedJob?.customer || selectedJob?.customerName || current.customer || "";
  const confLine = String(
    current.confirmationNumber || current.ref || current.checkNumber || ""
  ).trim();
  const payAmtLine = String(current.amount || current.extracted?.amount || "").trim();
  const openDue =
    selectedJob?.openBalance != null && selectedJob?.openBalance !== ""
      ? fmt$(selectedJob.openBalance)
      : selectedJob?.amount
        ? fmt$(selectedJob.amount)
        : "";
  const fromLine = String(current.fromName || current.payer || "").trim();
  const memoLine = String(current.memo || current.extracted?.memo || "").trim();
  const dateLine = String(current.date || "").slice(0, 10);
  const suggestionChanged =
    Boolean(pickJobId) &&
    Boolean(current.jobId) &&
    String(pickJobId) !== String(current.jobId);

  return (
    <div
      className="fixed z-[65] left-2 right-2 lg:right-auto lg:left-[calc(16rem+0.75rem)] top-[4.5rem] lg:top-20 w-[min(100vw-1rem,28rem)] max-h-[min(82vh,40rem)] overflow-y-auto overscroll-contain rounded-2xl bg-white shadow-2xl border border-slate-200 pointer-events-auto"
      data-testid="pending-payment-prompt"
      data-prompt-dock="rail"
      role="dialog"
      aria-modal="false"
      aria-label={title}
      style={{
        WebkitOverflowScrolling: "touch",
        touchAction: "pan-y",
        willChange: "scroll-position",
      }}
    >
      <div className="w-full">
        <div className="px-4 pt-4 pb-2 border-b border-slate-100">
          <button
            type="button"
            aria-label="Close"
            className="float-right w-8 h-8 rounded-full bg-slate-100 text-slate-500 font-bold text-sm"
            onClick={() => {
              // Always allow dismiss — never trapped behind busy/autofill (Levi 2026-09-01).
              if (snoozing) setSnoozing(false);
              else onDismiss();
            }}
            data-testid="pending-payment-close"
          >
            ✕
          </button>
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-brand">
            {showAckCard
              ? "Applied — needs your OK"
              : needsMatch || !selectedJob
                ? "Where does it go?"
                : "Payment to approve"}
          </div>
          <h2 className="text-lg font-extrabold text-slate-900 leading-tight mt-0.5">
            {snoozing ? "Remind me later" : title}
          </h2>
          {/* Match always editable — Change is first/tappable (Levi 2026-08-05 wrong Marozov #251741) */}
          <div className="mt-2 space-y-2" data-testid="pending-payment-summary">
            {cust || inv || !showAckCard ? (
              <button
                type="button"
                className="w-full text-left rounded-xl border-2 border-brand/35 bg-brand/5 px-3 py-2.5 active:bg-brand/10"
                onClick={() =>
                  focusJobPicker({
                    clearPick: false,
                    // Open search to change — show full list until they tap one (Levi 2026-08-05).
                    expandList: true,
                    // Prefill payer name so Yosef/Yossi Sternberg ranks immediately.
                    seedQuery: String(current.fromName || current.payer || "").trim(),
                  })
                }
                data-testid="pending-payment-change-match"
                disabled={busy}
                aria-label="Change customer or invoice"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="text-[11px] font-extrabold uppercase tracking-wide text-brand">
                      {suggestionChanged ? "Applying to" : cust || inv ? "Suggested — tap to change" : "Customer / invoice"}
                    </span>
                    <div className="font-extrabold text-slate-900 truncate mt-0.5">
                      {cust || "Tap to pick customer"}
                    </div>
                    {inv || openDue ? (
                      <div className="text-slate-700 text-xs mt-0.5 font-semibold">
                        {inv ? `#${inv}` : "No inv #"}
                        {openDue ? ` · due ${openDue}` : ""}
                      </div>
                    ) : null}
                  </div>
                  <span className="shrink-0 mt-0.5 text-[12px] font-extrabold uppercase tracking-wide text-white bg-brand rounded-full px-3 py-1">
                    Change
                  </span>
                </div>
              </button>
            ) : null}
            <div className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 text-sm text-slate-800 space-y-1 leading-snug">
              {payAmtLine ? (
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">This payment</span>
                  <div className="font-semibold text-emerald-700">
                    {payAmtLine.startsWith("$") ? payAmtLine : `$${payAmtLine}`}
                  </div>
                </div>
              ) : null}
              {confLine ? (
                <div className={payAmtLine ? "border-t border-slate-200/80 pt-1" : ""}>
                  <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    {current.kind === "zelle" ? "Confirmation" : "Check #"}
                  </span>
                  <div className="font-mono text-[13px] font-semibold break-all">{confLine}</div>
                </div>
              ) : null}
              {fromLine ? (
                <div className={payAmtLine || confLine ? "border-t border-slate-200/80 pt-1" : ""}>
                  <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">From</span>
                  <div className="font-semibold">{fromLine}</div>
                </div>
              ) : null}
              {dateLine ? (
                <div className={payAmtLine || confLine || fromLine ? "border-t border-slate-200/80 pt-1" : ""}>
                  <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Date</span>
                  <div className="font-semibold">{dateLine}</div>
                </div>
              ) : null}
              {memoLine ? (
                <div className="border-t border-slate-200/80 pt-1">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Memo</span>
                  <div className="font-semibold">{memoLine}</div>
                </div>
              ) : null}
              {!cust && !inv && !payAmtLine && !confLine ? (
                <div className="text-slate-600">Review the photo, Autofill, then Approve.</div>
              ) : null}
            </div>
          </div>
          <p className="text-[11px] text-slate-500 mt-1.5">
            Source: {current.source === "pay_page" ? "Customer pay link" : current.source || "Bank / email"}
          </p>
          {/* Ignore / Not now up top — don't bury behind scroll or ✕ snooze (Levi 2026-09-01). */}
          {!snoozing ? (
            <div className="mt-2.5 grid grid-cols-2 gap-2" data-testid="pending-payment-quick-dismiss">
              <button
                type="button"
                className="btn-ghost w-full text-xs font-bold text-slate-600 py-2 active:scale-[0.98] active:bg-slate-100"
                onClick={onDismiss}
                data-testid="pending-payment-ignore-top"
              >
                Ignore — already recorded
              </button>
              <button
                type="button"
                className="btn-ghost w-full text-xs font-bold text-slate-600 py-2 active:scale-[0.98] active:bg-slate-100"
                onClick={() => {
                  tapFeedback();
                  setSnoozing(true);
                }}
                data-testid="pending-payment-not-now-top"
              >
                Not now
              </button>
            </div>
          ) : null}
        </div>

        {snoozing ? (
          <div className="px-4 py-4">
            <DismissSnoozePanel
              lead="A payment that came in never just goes away — when should I bring it back?"
              onSnooze={onSnooze}
              onCancel={() => setSnoozing(false)}
              onDismiss={onDismiss}
            />
          </div>
        ) : showAckCard ? (
          /* Auto-applied Zelle: sticky until Got it / Edit / more info (Levi 2026-08-03) */
          <div className="px-4 py-4 flex flex-col gap-2" data-testid="pending-payment-auto-ack">
            <p className="text-sm text-slate-700 leading-snug">
              We matched this payment and applied it on the job. It stays here until you say Got it,
              Edit, or Get more information.
            </p>
            <button
              type="button"
              className="btn bg-brand text-white w-full font-bold active:scale-[0.98] active:brightness-95 transition-transform"
              onClick={onGotIt}
              data-testid="pending-payment-got-it"
            >
              Got it
            </button>
            <button
              type="button"
              className="btn bg-slate-800 text-white w-full font-bold active:scale-[0.98] active:brightness-95 transition-transform"
              onClick={() => {
                tapFeedback();
                startTransition(() => setEditMode(true));
              }}
              data-testid="pending-payment-edit"
            >
              Edit
            </button>
            <button
              type="button"
              className="btn bg-amber-700 text-white w-full font-bold"
              onClick={() =>
                focusJobPicker({
                  clearPick: true,
                  seedQuery: String(fromLine || "").trim(),
                })
              }
              data-testid="pending-payment-wrong-match"
            >
              Wrong customer / invoice
            </button>
            <button
              type="button"
              className="btn-ghost w-full text-sm"
              onClick={() =>
                showToast(
                  [
                    confLine ? `Conf ${confLine}` : null,
                    fromLine ? `From ${fromLine}` : null,
                    memoLine ? `Memo ${memoLine}` : null,
                    current.source ? `Source ${current.source}` : null,
                    current.matchScore != null ? `Match score ${current.matchScore}` : null,
                    selectedJob?.id ? `Job ${selectedJob.id}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "No extra detail on this notice"
                )
              }
              data-testid="pending-payment-more-info"
            >
              Get more information
            </button>
            <button
              type="button"
              className="btn-ghost w-full text-sm active:scale-[0.98] active:bg-slate-100 transition-transform"
              onClick={() => {
                tapFeedback();
                setSnoozing(true);
              }}
              data-testid="pending-payment-not-now"
            >
              Not now — remind me later
            </button>
            <button
              type="button"
              className="btn-ghost w-full text-sm text-slate-500 active:scale-[0.98] active:bg-slate-100 transition-transform"
              onClick={onDismiss}
              data-testid="pending-payment-ignore"
            >
              Ignore — I already recorded this
            </button>
          </div>
        ) : (
          <>
          {showJobPicker ? (
            <div
              ref={jobPickerRef}
              className="px-4 pt-3 space-y-2 border-b border-slate-100 pb-3"
              data-testid="pending-payment-where"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-800 leading-snug">
                  {selectedJob
                    ? "Wrong customer or invoice? Search and pick the right one."
                    : "Pick the customer / open invoice."}
                </p>
              </div>
              <p className="text-xs text-slate-500 -mt-1">
                Search by name (Yosef finds Yossi), address, invoice #, or amount. Customers not on the board yet still show up.
              </p>
              <input
                ref={jobSearchRef}
                className="input w-full"
                placeholder="Search customer, address, invoice #, or amount…"
                value={pickQuery}
                onChange={(e) => {
                  // Typing again re-opens the full suggestion list (Levi 2026-08-05).
                  setPickQuery(e.target.value);
                  setPickLocked(false);
                }}
                onFocus={() => {
                  // Focus alone does not expand if already locked — type to change.
                }}
                // Keep search tappable while rank/autofill runs (Levi 2026-09-02 swipe).
                data-testid="pending-payment-job-search"
                autoComplete="off"
              />
              <div
                className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100"
                data-testid="pending-payment-job-list"
              >
                {(() => {
                  // Once Levi taps a customer/invoice, collapse the list to that
                  // pick only so leftover "likely match" rows disappear.
                  const selectedId = String(pickJobId || selectedJob?.id || "");
                  const rows =
                    pickLocked && selectedId
                      ? matchCandidates.filter(({ job: j }) => String(j.id) === selectedId)
                      : matchCandidates;
                  const showRows =
                    pickLocked && selectedId && rows.length === 0 && selectedJob
                      ? [{ job: selectedJob, score: 100 }]
                      : rows;
                  const showCust = !pickLocked && custMatches.length > 0;
                  if (showRows.length === 0 && !showCust) {
                    return (
                      <div className="px-3 py-3 text-sm text-slate-500">
                        {rankBusy || custSearchBusy
                          ? "Finding matches…"
                          : "No open invoices matched — try another name spelling, or Ignore if you already recorded it."}
                      </div>
                    );
                  }
                  return (
                    <>
                      {showRows.map(({ job: j, score }) => {
                        const selected = selectedId === String(j.id);
                        return (
                          <button
                            type="button"
                            key={j.id}
                            className={`w-full text-left px-3 py-2.5 text-sm ${
                              selected ? "bg-brand/10 ring-inset ring-2 ring-brand" : "bg-white active:bg-slate-50"
                            }`}
                            onClick={() => {
                              setPickJobId(j.id);
                              setPickQuery(
                                String(j.customer || j.customerName || j.invoiceNo || "").trim()
                              );
                              setPickLocked(true);
                              setCustMatches([]);
                            }}
                            data-testid={"pending-payment-job-" + j.id}
                          >
                            <div className="font-extrabold text-slate-900">
                              {j.customer || j.customerName || "Customer"}
                              {selected && pickLocked ? " ✓" : ""}
                            </div>
                            <div className="text-slate-600 text-xs mt-0.5">
                              {j.invoiceNo ? `#${j.invoiceNo}` : "No inv #"}
                              {j.openBalance != null && j.openBalance !== ""
                                ? ` · due ${fmt$(j.openBalance)}`
                                : ""}
                            </div>
                            <div className="text-slate-500 text-xs truncate">
                              {j.serviceAddress || j.address || ""}
                              {!pickLocked && score >= 40 ? " · likely match" : ""}
                            </div>
                          </button>
                        );
                      })}
                      {showCust
                        ? custMatches.map((c) => (
                            <button
                              type="button"
                              key={"qbo-" + (c.id || c.name)}
                              className="w-full text-left px-3 py-2.5 text-sm bg-amber-50/80 active:bg-amber-100"
                              onClick={() => void pickQboCustomer(c)}
                              disabled={busy}
                              data-testid={"pending-payment-qbo-cust-" + (c.id || "x")}
                            >
                              <div className="font-extrabold text-slate-900">{c.name}</div>
                              <div className="text-amber-800 text-xs mt-0.5 font-semibold">
                                In QuickBooks — not on the board yet · tap to open a job
                              </div>
                              {c.billingAddress ? (
                                <div className="text-slate-500 text-xs truncate">{c.billingAddress}</div>
                              ) : null}
                            </button>
                          ))
                        : null}
                    </>
                  );
                })()}
              </div>
              {pickLocked ? (
                <p className="text-[11px] text-slate-500">
                  Selected — type in the search box to pick a different customer.
                </p>
              ) : null}
            </div>
          ) : null}
          {current.proofUrl ? (
            <div className="px-4 pt-3">
              <PaymentImageZoom src={current.proofUrl} alt="Check or payment photo" />
            </div>
          ) : null}

          <div className="px-4 py-3 space-y-2.5">
            {current.proofUrl ? (
            <div className="flex gap-2">
              <button
                type="button"
                className="btn bg-accent text-white flex-1 text-sm"
                onClick={runAutofill}
                disabled={autofillBusy || busy || !current.proofUrl}
                data-testid="pending-payment-autofill"
              >
                {autofillBusy ? "Reading…" : autofillDone ? "✓ Autofilled" : "Autofill from photo"}
              </button>
            </div>
            ) : null}

            <Fld label="Amount">
              <input
                className="input"
                value={amt}
                onChange={(e) => setAmt(e.target.value)}
                inputMode="decimal"
                disabled={busy}
                data-testid="pending-payment-amount"
              />
            </Fld>
            <Fld label={current.kind === "zelle" ? "Confirmation #" : "Check number"}>
              <input
                className="input"
                value={ref}
                onChange={(e) => setRef(e.target.value)}
                disabled={busy}
                data-testid="pending-payment-ref"
              />
            </Fld>
            <Fld label="Memo">
              <input className="input" value={memo} onChange={(e) => setMemo(e.target.value)} disabled={busy} />
            </Fld>
            <Fld label="Date">
              <input className="input" type="date" value={dt} onChange={(e) => setDt(e.target.value)} disabled={busy} />
            </Fld>
            <Fld label="Deposit to">
              <select className="input" value={deposit} onChange={(e) => setDeposit(e.target.value)} disabled={busy}>
                {depositBanks.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </Fld>
          </div>

          <div className="px-4 pb-4 flex flex-col gap-2">
            <button
              type="button"
              className="btn bg-brand text-white w-full font-bold active:scale-[0.98] active:brightness-95 transition-transform"
              onClick={onApprove}
              disabled={busy || (!selectedJob && !pickJobId)}
              data-testid="pending-payment-approve"
            >
              {busy
                ? "Saving…"
                : !selectedJob && !pickJobId
                  ? "Apply to selected invoice"
                  : suggestionChanged
                    ? "Approve on selected invoice"
                    : "Approve payment"}
            </button>
            <button
              type="button"
              className="btn-ghost w-full text-sm active:scale-[0.98] active:bg-slate-100 transition-transform"
              onClick={() => {
                tapFeedback();
                setSnoozing(true);
              }}
              data-testid="pending-payment-not-now"
            >
              Not now — remind me later
            </button>
            <button
              type="button"
              className="btn-ghost w-full text-sm text-slate-500 active:scale-[0.98] active:bg-slate-100 transition-transform"
              onClick={onDismiss}
              data-testid="pending-payment-ignore"
            >
              Ignore — I already recorded this
            </button>
          </div>
          </>
        )}
      </div>
    </div>
  );
}
