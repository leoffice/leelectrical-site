// Server-side incremental ov patch (perf Batch B) — merge semantics must
// match the client's data/merge.js, and the audit cap must actually trim.
import { describe, it, expect } from "vitest";
import {
  deepMerge,
  capAuditLog,
  AUDIT_LOG_CAP,
  filledWinsJob,
  dropEmptyFilledWinsPatch,
  mergeOverlayFilledWins,
} from "../../netlify/functions/lib/ovPatch.mjs";
import { deepMerge as clientDeepMerge } from "../src/data/merge.js";

describe("ovPatch.deepMerge — matches client semantics", () => {
  const cases = [
    // objects merge recursively
    [{ a: { x: 1, y: 2 } }, { a: { y: 3, z: 4 } }],
    // arrays are REPLACED, not concatenated
    [{ lines: [{ q: 1 }, { q: 2 }] }, { lines: [{ q: 9 }] }],
    // scalars replaced; undefined skipped; null wins
    [{ a: 1, b: "x", c: 2 }, { a: 2, b: undefined, c: null }],
    // patch onto missing key
    [{}, { fresh: { deep: [1, 2, 3] } }],
    // non-object base replaced by object patch
    [{ a: 5 }, { a: { now: "obj" } }],
  ];
  for (const [base, patch] of cases) {
    it("case " + JSON.stringify(patch).slice(0, 40), () => {
      expect(deepMerge(base, patch)).toEqual(clientDeepMerge(base, patch));
    });
  }

  it("does not mutate inputs", () => {
    const base = { a: { x: 1 }, list: [1] };
    const patch = { a: { y: 2 } };
    deepMerge(base, patch);
    expect(base).toEqual({ a: { x: 1 }, list: [1] });
  });
});

describe("ovPatch.capAuditLog", () => {
  const entry = (i) => ({ id: "e" + i, at: new Date(1700000000000 + i * 1000).toISOString(), entityId: "J-1" });

  it("under cap: returned unchanged (same ref, no rewrite)", () => {
    const byId = {};
    for (let i = 0; i < 10; i++) byId["e" + i] = entry(i);
    const log = { byId, schema: 1 };
    expect(capAuditLog(log)).toBe(log);
  });

  it("over cap: keeps the NEWEST entries, drops oldest", () => {
    const byId = {};
    const n = AUDIT_LOG_CAP + 25;
    for (let i = 0; i < n; i++) byId["e" + i] = entry(i);
    const out = capAuditLog({ byId, schema: 1 });
    const ids = Object.keys(out.byId);
    expect(ids.length).toBe(AUDIT_LOG_CAP);
    expect(out.byId["e0"]).toBeUndefined();
    expect(out.byId["e24"]).toBeUndefined();
    expect(out.byId["e25"]).toBeTruthy();
    expect(out.byId["e" + (n - 1)]).toBeTruthy();
  });

  it("strips the legacy entries[] duplicate list", () => {
    const log = { byId: { e1: entry(1) }, entries: [entry(1)], schema: 1 };
    const out = capAuditLog(log);
    expect(out.entries).toBeUndefined();
    expect(out.byId.e1).toBeTruthy();
  });

  it("passes through junk shapes untouched", () => {
    expect(capAuditLog(null)).toBe(null);
    const noById = { entries: 5 };
    expect(capAuditLog(noById)).toBe(noById);
  });
});

describe("ovPatch filled-wins — open pages cannot clear invoice numbers", () => {
  it("keeps a filled invoice number when the incoming job blanks it", () => {
    const stored = { invoiceNo: "D-201987", estimateNo: "201987", amount: "$780" };
    const incoming = { invoiceNo: "", estimateNo: "201987", amount: "$1,560", title: "Kitchen" };
    const out = filledWinsJob(stored, incoming);
    expect(out.invoiceNo).toBe("D-201987");
    expect(out.amount).toBe("$1,560");
    expect(out.title).toBe("Kitchen");
  });

  it("drops empty invoiceNo from a PATCH so deepMerge cannot wipe it", () => {
    const patch = dropEmptyFilledWinsPatch(
      { invoiceNo: "251860", attachments: [{ name: "letter.pdf" }] },
      { invoiceNo: "", title: "Shared meter", attachments: [] }
    );
    expect(patch.invoiceNo).toBeUndefined();
    expect(patch.attachments).toBeUndefined();
    expect(patch.title).toBe("Shared meter");
  });

  it("full-ov POST from an old page cannot drop a deposit invoice job", () => {
    const stored = {
      "local-est": { id: "local-est", estimateNo: "201987", invoiceNo: "D-201987" },
      "local-dep-201987": { id: "local-dep-201987", invoiceNo: "D-201987", amount: "$780" },
    };
    const incoming = {
      "local-est": { id: "local-est", estimateNo: "201987", invoiceNo: "" },
    };
    const out = mergeOverlayFilledWins(stored, incoming);
    expect(out["local-est"].invoiceNo).toBe("D-201987");
    expect(out["local-dep-201987"].invoiceNo).toBe("D-201987");
  });

  it("an older full-book write cannot roll a later save backward", () => {
    const stored = {
      "local-new": {
        id: "local-new",
        estimateNo: "260709",
        amount: "$6,200",
        title: "new copy",
        _savedAt: 200,
      },
      "local-other": {
        id: "local-other",
        estimateNo: "260710",
        amount: "$15,210",
        _savedAt: 180,
      },
    };
    const incoming = {
      "local-new": {
        id: "local-new",
        estimateNo: "260709",
        amount: "$1",
        title: "old copy",
        _savedAt: 100,
      },
    };
    const out = mergeOverlayFilledWins(stored, incoming);
    expect(out["local-new"].title).toBe("new copy");
    expect(out["local-new"].amount).toBe("$6,200");
    expect(out["local-other"].estimateNo).toBe("260710");
  });

  it("a newer edit still wins over the stored copy", () => {
    const out = filledWinsJob(
      { estimateNo: "260709", title: "old", _savedAt: 100 },
      { estimateNo: "260709", title: "new", amount: "$6,200", _savedAt: 300 }
    );
    expect(out.title).toBe("new");
    expect(out.amount).toBe("$6,200");
  });
});
