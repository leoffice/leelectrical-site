/**
 * Identical jobsdata set/merge must not bump ts/ETag (freeze amplification).
 * Levi 2026-09-08 — Customers Search / whole-app freeze under redundant host pushes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindStorageEnv } from "../../netlify/functions/lib/storage/index.mjs";
import { _clearTenantCache } from "../../netlify/functions/lib/tenant.mjs";
import jobsdataHandler, {
  jobsListsEqual,
  jobsContentFingerprint,
} from "../../netlify/functions/jobsdata.mjs";

function makeKV() {
  const m = new Map();
  return {
    _map: m,
    async get(key, type) {
      const raw = m.get(key);
      if (raw == null) return null;
      return type === "json" ? JSON.parse(raw) : raw;
    },
    async put(key, val) {
      m.set(key, typeof val === "string" ? val : JSON.stringify(val));
    },
    async getWithMetadata(key, type) {
      const raw = m.get(key);
      if (raw == null) return null;
      return { value: type === "json" ? JSON.parse(raw) : raw, metadata: {} };
    },
    async delete(key) {
      m.delete(key);
    },
    async list({ prefix } = {}) {
      const keys = [...m.keys()]
        .filter((k) => !prefix || k.startsWith(prefix))
        .map((name) => ({ name }));
      return { keys };
    },
  };
}

const TOKEN_TENANT = { tokA: "le" };
let kv;

beforeEach(() => {
  kv = makeKV();
  bindStorageEnv({ STORAGE_BACKEND: "cloudflare", LE_KV: kv });
  _clearTenantCache();
  vi.stubGlobal("fetch", async (url, init) => {
    if (String(url).includes("/rest/v1/profiles")) {
      const auth = (init && init.headers && init.headers.Authorization) || "";
      const tok = String(auth).replace(/^Bearer\s+/i, "");
      const tenant = TOKEN_TENANT[tok];
      return { ok: true, json: async () => (tenant ? [{ tenant_id: tenant }] : []) };
    }
    throw new Error("unexpected fetch: " + url);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function req(method, url, { token = "tokA", body } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (body != null) headers["content-type"] = "application/json";
  return new Request(url, {
    method,
    headers,
    body: body != null ? JSON.stringify(body) : undefined,
  });
}
const asJson = async (res) => JSON.parse(await res.text());
const JOBS_URL = "https://leelectrical.us/.netlify/functions/jobsdata";

describe("jobsListsEqual", () => {
  it("treats same job content as equal", () => {
    const a = [{ id: "1", customer: "A", amount: 10 }];
    const b = [{ id: "1", customer: "A", amount: 10 }];
    expect(jobsListsEqual(a, b)).toBe(true);
    expect(jobsContentFingerprint(a)).toBe(jobsContentFingerprint(b));
  });

  it("detects content changes", () => {
    expect(jobsListsEqual([{ id: "1", amount: 10 }], [{ id: "1", amount: 11 }])).toBe(false);
  });
});

describe("jobsdata identical set/merge no-op", () => {
  it("identical set with no pending request keeps ts and skips rewrite", async () => {
    const jobs = [{ id: "J1", customer: "Ada", amount: 100 }];
    const first = await asJson(
      await jobsdataHandler(req("POST", JOBS_URL, { body: { op: "set", jobs } }))
    );
    expect(first.jobs).toHaveLength(1);
    const ts1 = first.ts;
    const synced1 = first.syncedAt;

    const second = await asJson(
      await jobsdataHandler(req("POST", JOBS_URL, { body: { op: "set", jobs } }))
    );
    expect(second.ts).toBe(ts1);
    expect(second.syncedAt).toBe(synced1);

    const get1 = await jobsdataHandler(req("GET", JOBS_URL));
    const etag1 = get1.headers.get("etag");
    expect(etag1).toBeTruthy();
    const get2 = await jobsdataHandler(
      new Request(JOBS_URL, {
        method: "GET",
        headers: { Authorization: "Bearer tokA", "if-none-match": etag1 },
      })
    );
    expect(get2.status).toBe(304);
  });

  it("identical set still writes when clearing a pending request", async () => {
    const jobs = [{ id: "J2", customer: "Bea", amount: 50 }];
    await asJson(
      await jobsdataHandler(req("POST", JOBS_URL, { body: { op: "set", jobs } }))
    );
    const requested = await asJson(
      await jobsdataHandler(req("POST", JOBS_URL, { body: { op: "request" } }))
    );
    expect(requested.request).toBeTruthy();
    const tsReq = requested.ts;

    const fulfilled = await asJson(
      await jobsdataHandler(req("POST", JOBS_URL, { body: { op: "set", jobs } }))
    );
    expect(fulfilled.request).toBe(0);
    expect(fulfilled.ts).toBeGreaterThan(tsReq);
  });

  it("identical merge with no pending request is a no-op", async () => {
    const jobs = [
      { id: "M1", customer: "Cam", amount: 1 },
      { id: "M2", customer: "Dan", amount: 2 },
    ];
    const first = await asJson(
      await jobsdataHandler(req("POST", JOBS_URL, { body: { op: "set", jobs } }))
    );
    const ts1 = first.ts;
    const second = await asJson(
      await jobsdataHandler(
        req("POST", JOBS_URL, {
          body: { op: "merge", jobs: [{ id: "M1", customer: "Cam", amount: 1 }] },
        })
      )
    );
    expect(second.ts).toBe(ts1);
    expect(second.jobs).toHaveLength(2);
  });

  it("merge that changes a field bumps ts", async () => {
    const jobs = [{ id: "M3", customer: "Eve", amount: 3 }];
    const first = await asJson(
      await jobsdataHandler(req("POST", JOBS_URL, { body: { op: "set", jobs } }))
    );
    const second = await asJson(
      await jobsdataHandler(
        req("POST", JOBS_URL, {
          body: { op: "merge", jobs: [{ id: "M3", customer: "Eve", amount: 9 }] },
        })
      )
    );
    expect(second.ts).toBeGreaterThan(first.ts);
    expect(second.jobs[0].amount).toBe(9);
  });
});
