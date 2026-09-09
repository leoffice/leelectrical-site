// Unit tests for the NetlifyStoreAdapter merge logic (mocked fetch).
// Merge semantics match app/sleek.html's merge2(): objects merge recursively,
// arrays and scalars are REPLACED by the overlay.
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyOverlay, blankJob, deepMerge, mergeJobs } from "../src/data/merge.js";
import { createNetlifyAdapter } from "../src/data/netlifyAdapter.js";

const BASE_JOB = {
  id: "JP-001",
  customer: "Peretz Chein",
  title: "Main panel upgrade",
  amount: "$2,300",
  invoiceNo: "251841",
  paid: false,
  notes: "",
  invoiceHistory: [{ date: "2026-06-30", kind: "Invoice sent" }],
  status: { Lead: { s: "done", d: "2026-06-29" }, "Site Visit": { s: "skipped" } },
};

describe("deepMerge", () => {
  it("merges nested objects, patch wins on scalars", () => {
    const out = deepMerge({ a: 1, b: { x: 1, y: 2 } }, { a: 9, b: { y: 3, z: 4 } });
    expect(out).toEqual({ a: 9, b: { x: 1, y: 3, z: 4 } });
  });
  it("does not mutate inputs", () => {
    const base = { b: { x: 1 } };
    deepMerge(base, { b: { x: 2 } });
    expect(base.b.x).toBe(1);
  });
  it("replaces arrays instead of merging them", () => {
    expect(deepMerge({ a: [1, 2] }, { a: [3] })).toEqual({ a: [3] });
  });
});

describe("applyOverlay (sleek merge2 semantics)", () => {
  it("overlay fields win over base", () => {
    const m = applyOverlay(BASE_JOB, { amount: "$2,500", paid: true });
    expect(m.amount).toBe("$2,500");
    expect(m.paid).toBe(true);
    expect(m.customer).toBe("Peretz Chein"); // untouched base field survives
  });
  it("merges status per-stage (does not wipe other stages)", () => {
    const m = applyOverlay(BASE_JOB, { status: { Invoiced: { s: "done", d: "2026-07-01" } } });
    expect(m.status.Invoiced).toEqual({ s: "done", d: "2026-07-01" });
    expect(m.status.Lead).toEqual({ s: "done", d: "2026-06-29" });
    expect(m.status["Site Visit"]).toEqual({ s: "skipped" });
  });
  it("REPLACES invoiceHistory (overlay stores the full list, like sleek)", () => {
    const m = applyOverlay(BASE_JOB, {
      invoiceHistory: [
        { date: "2026-06-30", kind: "Invoice sent" },
        { date: "2026-07-02", kind: "Reminder" },
      ],
    });
    expect(m.invoiceHistory).toHaveLength(2);
    expect(m.invoiceHistory[1].kind).toBe("Reminder");
  });
});

describe("mergeJobs", () => {
  const ov = {
    "JP-001": { amount: "$2,500", status: { Invoiced: { s: "done" } } },
    "LOCAL-9": { _new: true, customer: "New Guy", title: "Outlet swap" },
    "JP-002": { _deleted: true },
    "JP-003": { _archived: true },
    "GHOST-1": { customer: "Not new, not base" }, // no _new, not local-* -> ignored
    "local-thin": { qboCustomerId: "1608", customer: "Mordechai Nemni" }, // thin local survives
  };
  const base = [BASE_JOB, { id: "JP-002", customer: "Gone" }, { id: "JP-003", customer: "Archived" }];

  it("overlay wins, _new jobs included, _deleted dropped, _archived kept+flagged", () => {
    const out = mergeJobs(base, ov);
    const ids = out.map((j) => j.id).sort();
    expect(ids).toEqual(["JP-001", "JP-003", "LOCAL-9", "local-thin"]);
    expect(out.find((j) => j.id === "JP-001").amount).toBe("$2,500");
    expect(out.find((j) => j.id === "JP-003")._archived).toBe(true); // Archive tab needs it
    const local = out.find((j) => j.id === "LOCAL-9");
    expect(local.customer).toBe("New Guy");
    expect(local.status).toEqual(blankJob("LOCAL-9").status); // scaffolded from blank
    const thin = out.find((j) => j.id === "local-thin");
    expect(thin.customer).toBe("Mordechai Nemni");
    expect(thin.qboCustomerId).toBe("1608");
    expect(thin._new).toBe(true); // recovered so later thin patches still show
  });
  it("handles empty overlay and empty base", () => {
    expect(mergeJobs([BASE_JOB], null)).toHaveLength(1);
    expect(mergeJobs([], { "LOCAL-1": { _new: true } })).toHaveLength(1);
    expect(mergeJobs([], {})).toEqual([]);
  });

  it("paid permit renew soft-deleted still surfaces for Deploy (LE-2702)", () => {
    const ov = {
      "local-1786389117648": {
        _new: true,
        _deleted: true,
        _archived: true,
        deletedAt: "2026-08-10T19:38:38.892Z",
        customer: "Yosef Beshari",
        invoiceNo: "LE-2702",
        serviceAddress: "40 Hampton Pl",
        amount: 365,
        paid: true,
        openBalance: 0,
        payments: [{ amount: 365, method: "ACH" }],
        title: "City electrical permit renewal — B01126007-L1-EL",
        permitRenew: {
          mock: true,
          phase: "A",
          scenarioId: "hampton-yossi",
          permitNo: "B01126007-L1-EL",
          paid: true,
          paidAt: "2026-08-11",
          paidAmount: 365,
          nextStep: "update_permit",
          queueUpdatePermit: true,
          deployUpdate: true,
        },
      },
    };
    const out = mergeJobs([], ov);
    expect(out).toHaveLength(1);
    const j = out[0];
    expect(j.id).toBe("local-1786389117648");
    expect(j.invoiceNo).toBe("LE-2702");
    expect(j._deleted).toBe(false);
    expect(j.paid).toBe(true);
    expect(j.permitRenew.nextStep).toBe("update_permit");
  });

  it("confirmed invoice + payment soft-deleted still surfaces (Levi: no vanish)", () => {
    const ov = {
      "qbo-999001": {
        _deleted: true,
        deletedAt: "2026-08-11T12:00:00.000Z",
        customer: "Test Paid Co",
        invoiceNo: "999001",
        _invoiceConfirmed: true,
        amount: 1200,
        payments: [{ id: "p1", amount: 500, method: "Zelle", date: "2026-08-11" }],
        title: "Panel upgrade",
      },
    };
    const base = [{ id: "qbo-999001", customer: "Test Paid Co", invoiceNo: "999001" }];
    const out = mergeJobs(base, ov);
    expect(out.map((j) => j.id)).toContain("qbo-999001");
    const j = out.find((j) => j.id === "qbo-999001");
    expect(j._deleted).toBe(false);
    expect(j.payments).toHaveLength(1);
    expect(j.invoiceNo).toBe("999001");
  });

  it("intentional invoice-dedupe removal stays gone even with invoice # (Levi 2026-09-09)", () => {
    const ov = {
      "qbo-999002": {
        _deleted: true,
        _dedupeRemoved: true,
        deletedAt: "2026-09-09T12:00:00.000Z",
        customer: "Dup Co",
        invoiceNo: "999002",
        amount: 800,
        title: "Stub copy",
      },
    };
    const base = [
      { id: "local-1", customer: "Dup Co", invoiceNo: "999002", amount: 800 },
      { id: "qbo-999002", customer: "Dup Co", invoiceNo: "999002", amount: 800 },
    ];
    const out = mergeJobs(base, ov);
    expect(out.map((j) => j.id)).toEqual(["local-1"]);
  });

  it("numbered estimate soft-deleted still surfaces (Levi 2026-08-13)", () => {
    const ov = {
      "local-est-1": {
        _new: true,
        _deleted: true,
        customer: "The Perfect Management",
        estimateNo: "201974",
        amount: "$9,950",
        estimateLines: [{ itemName: "Service Upgrade", qty: 1, unitPrice: 7950 }],
      },
    };
    const out = mergeJobs([], ov);
    expect(out).toHaveLength(1);
    expect(out[0].estimateNo).toBe("201974");
    expect(out[0]._deleted).toBe(false);
  });

  it("confirmed estimate without number still surfaces", () => {
    const ov = {
      "local-est-2": {
        _new: true,
        _deleted: true,
        customer: "Draft Co",
        _estimateConfirmed: true,
        estimateLines: [{ itemName: "Labor", qty: 1, unitPrice: 500 }],
      },
    };
    const out = mergeJobs([], ov);
    expect(out.map((j) => j.id)).toContain("local-est-2");
    expect(out[0]._deleted).toBe(false);
  });

  it("estimate lines alone (no number/confirm yet) still surfaces", () => {
    const ov = {
      "local-est-3": {
        _new: true,
        _deleted: true,
        customer: "Draft Co",
        estimateLines: [{ itemName: "Labor", qty: 1, unitPrice: 500 }],
      },
    };
    const out = mergeJobs([], ov);
    expect(out.map((j) => j.id)).toContain("local-est-3");
    expect(out[0]._deleted).toBe(false);
  });

  // Regression: change-order edit that "won't stick" (inv #231595). The device
  // held a stale pre-CO overlay (1 line, $32k) while QuickBooks already had the
  // emailed change order (2 lines, $42k + $2.7k). The stale overlay must yield.
  describe("stale doc-overlay reconcile", () => {
    const base = {
      id: "qbo-231595",
      invoiceNo: "231595",
      invoiceEmailedAt: "2026-07-09",
      _docEmailed: true,
      invoiceProgressPct: 37.38,
      contractAmount: 42800,
      invoiceLines: [
        { itemName: "Installation", unitPrice: "42000", qty: 0.7955935, progressBilling: true },
        { itemName: "Installation", unitPrice: "2700", qty: 1, description: "Change Order 1" },
      ],
      payments: [{ id: "p-old", amount: "$5000" }],
    };
    const staleOv = {
      invoiceNo: "231595",
      invoiceProgressPct: 84.38,
      changeOrder: true,
      changeOrderSeq: 2,
      changeOrderLabel: "231595-CO-02",
      invoiceLines: [{ itemName: "Installation", unitPrice: 32000, qty: 0.8438068, progressBilling: true }],
      payments: [{ id: "p-new", amount: "$5000" }],
      // legacy overlay: no _savedAt -> treated as older than the QBO email
    };

    it("drops stale overlay lines so the emailed QBO change order shows", () => {
      const job = mergeJobs([base], { "qbo-231595": staleOv })[0];
      expect(job.invoiceLines).toHaveLength(2);
      expect(job.invoiceLines[0].unitPrice).toBe("42000");
      expect(job.invoiceLines[1].unitPrice).toBe("2700");
      expect(job.invoiceProgressPct).toBe(37.38); // stale 84.38 pruned
      expect(job.changeOrderLabel).toBe("231595-CO-02"); // CO tags + newer payments stay
      expect(job.payments[0].id).toBe("p-new");
    });

    it("keeps the overlay when it was saved AFTER the QBO email (in-flight edit)", () => {
      const fresh = { ...staleOv, _savedAt: Date.parse("2026-07-20") };
      const job = mergeJobs([base], { "qbo-231595": fresh })[0];
      expect(job.invoiceLines).toHaveLength(1); // local edit protected
      expect(job.invoiceLines[0].unitPrice).toBe(32000);
    });

    it("keeps a local-only edit to an un-emailed invoice", () => {
      const notEmailed = { ...base, invoiceEmailedAt: "", _docEmailed: false };
      const job = mergeJobs([notEmailed], { "qbo-231595": staleOv })[0];
      expect(job.invoiceLines).toHaveLength(1); // nothing to yield to
    });
  });
});

describe("NetlifyStoreAdapter (mocked fetch)", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubFetch(routes) {
    const calls = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url, opts = {}) => {
        const path = String(url).split("/functions/")[1].split("?")[0];
        calls.push({ path, method: opts.method || "GET", body: opts.body ? JSON.parse(opts.body) : null });
        const handler = routes[path];
        const data = typeof handler === "function" ? handler(calls[calls.length - 1]) : handler;
        return { ok: true, status: 200, json: async () => data };
      })
    );
    return calls;
  }

  it("listJobsMeta merges jobsdata with the state overlay + returns syncedAt", async () => {
    stubFetch({
      jobsdata: { jobs: [BASE_JOB], syncedAt: 1234 },
      state: { ov: { "JP-001": { paid: true }, "LOCAL-9": { _new: true, customer: "New Guy" } }, ts: 2 },
    });
    const api = createNetlifyAdapter();
    const meta = await api.listJobsMeta();
    expect(meta.jobs).toHaveLength(2);
    expect(meta.syncedAt).toBe(1234);
    expect(meta.jobs.find((j) => j.id === "JP-001").paid).toBe(true);
  });

  it("rejects SPA HTML (200 doctype) instead of Unexpected token '<'", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "text/html" : null) },
        text: async () => "<!DOCTYPE html><html><body>shell</body></html>",
        json: async () => {
          throw new Error("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON");
        },
      }))
    );
    const api = createNetlifyAdapter();
    await expect(api.listJobsMeta()).rejects.toThrow(/web page instead of data/i);
  });

  it("saveJob sends ONE incremental PATCH — no full-blob GET or POST (perf Batch B)", async () => {
    const calls = stubFetch({
      state: (call) =>
        call.method === "PATCH"
          ? { ok: true, ts: 99, patched: String(call.body.id) }
          : { ov: {}, ts: 5 },
    });
    const api = createNetlifyAdapter();
    const r = await api.saveJob("JP-001", { paid: true, status: { Invoiced: { s: "done" } } });

    expect(r).toMatchObject({ ok: true, ts: 99 });
    const stateCalls = calls.filter((c) => c.path.startsWith("state"));
    expect(stateCalls).toHaveLength(1); // no freshState GET on the save path
    expect(stateCalls[0].method).toBe("PATCH");
    expect(stateCalls[0].body).toMatchObject({
      id: "JP-001",
      patch: { paid: true, status: { Invoiced: { s: "done" } } },
    });
    // The full ov never rides on the wire.
    expect(stateCalls[0].body.ov).toBeUndefined();
  });

  it("saveJob falls back to legacy fetch-latest -> merge -> full-ov POST when the server does not ack the PATCH", async () => {
    const serverOv = {
      "JP-001": { notes: "existing note", status: { Lead: { s: "done" } } },
      "JP-777": { paid: true }, // other job's edits must survive the POST
    };
    const calls = stubFetch({
      // Old server: PATCH falls through to the read branch (returns { ov, ts },
      // writes nothing); POST returns { ok, ts } with no `patched` ack.
      state: (call) => (call.method === "POST" ? { ok: true, ts: 99 } : { ov: serverOv, ts: 5 }),
    });
    const api = createNetlifyAdapter();
    await api.saveJob("JP-001", { paid: true, status: { Invoiced: { s: "done" } } });

    const post = calls.find((c) => c.method === "POST" && c.body.ov);
    expect(post).toBeTruthy();
    expect(post.body.ov["JP-777"]).toEqual({ paid: true }); // not clobbered
    expect(post.body.ov["JP-001"]).toMatchObject({
      notes: "existing note",
      status: { Lead: { s: "done" }, Invoiced: { s: "done" } }, // per-stage merge
      paid: true,
    });
    // Every saved job is stamped so the stale-doc reconcile can date it.
    expect(post.body.ov["JP-001"]._savedAt).toEqual(expect.any(Number));
  });

  it("back-to-back saveJobs each send one PATCH; no GET on the save path", async () => {
    let postTs = 10;
    const calls = stubFetch({
      state: (call) => {
        if (call.method === "PATCH") {
          postTs += 1;
          return { ok: true, ts: postTs, patched: String(call.body.id) };
        }
        return { ov: { "JP-001": { notes: "n1" }, "JP-777": { paid: true } }, ts: 5 };
      },
    });
    const api = createNetlifyAdapter();
    await api.saveJob("JP-001", { paid: true });
    await api.saveJob("JP-001", { notes: "n2" });

    const patches = calls.filter((c) => c.method === "PATCH" && c.path === "state");
    expect(patches).toHaveLength(2);
    expect(patches.every((c) => !c.body.ov)).toBe(true);
    expect(calls.filter((c) => c.method === "GET" && c.path.startsWith("state"))).toHaveLength(0);
  });



  it("enqueueCommand posts op:enqueue with the exact idempotencyKey + surfaces dedupe", async () => {
    const calls = stubFetch({
      command: (call) => ({
        ok: true,
        deduped: true,
        command: { ...call.body.command, id: "c1", status: "queued" },
      }),
    });
    const api = createNetlifyAdapter();
    const { command, deduped } = await api.enqueueCommand(
      "send_invoice",
      "JP-001",
      { email: "x@y.z", invoiceNo: "251841" },
      "deterministic",
      "send_invoice:251841"
    );
    expect(calls[0].body.op).toBe("enqueue");
    expect(calls[0].body.command.idempotencyKey).toBe("send_invoice:251841");
    expect(calls[0].body.command.lane).toBe("deterministic");
    expect(command.status).toBe("queued");
    expect(deduped).toBe(true);
  });

  it("updateCommand posts op:update (retry / approvals)", async () => {
    const calls = stubFetch({ command: { ok: true } });
    const api = createNetlifyAdapter();
    await api.updateCommand("c9", { status: "queued", attempts: 0, error: null }, "manual retry (pro)");
    expect(calls[0].body).toEqual({
      op: "update",
      id: "c9",
      patch: { status: "queued", attempts: 0, error: null },
      note: "manual retry (pro)",
    });
  });

  it("listCommands filters by jobId; dev/chat helpers hit the right fns", async () => {
    const calls = stubFetch({
      command: { commands: [{ id: "a", jobId: "JP-001" }, { id: "b", jobId: "JP-002" }] },
      devtasks: { ok: true, tasks: [] },
      chat: { ok: true, messages: [] },
      iterate: { ok: true },
      jobsdata: { ok: true },
    });
    const api = createNetlifyAdapter();
    expect(await api.listCommands("JP-001")).toHaveLength(1);
    expect(await api.listCommands()).toHaveLength(2);
    await api.addDevTask({ desc: "x" });
    await api.patchDevTask("t1", { status: "approved" });
    await api.chatSend("pro-1", "m1", "hi");
    await api.iterate("hi", "pro-bubble:pro-1");
    await api.requestSync();
    const bodies = calls.filter((c) => c.method === "POST").map((c) => [c.path, c.body.op || c.body.message || c.body.source]);
    expect(bodies).toContainEqual(["devtasks", "add"]);
    expect(bodies).toContainEqual(["devtasks", "patch"]);
    expect(bodies).toContainEqual(["chat", "msg"]);
    expect(bodies).toContainEqual(["jobsdata", "request"]);
    const it2 = calls.find((c) => c.path === "iterate");
    expect(it2.body).toEqual({ message: "hi", source: "pro-bubble:pro-1" });
  });
});
