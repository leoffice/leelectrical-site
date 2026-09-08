/**
 * Customers empty-q board projection + identical-write skip (Levi 2026-09-08 typing freeze).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindStorageEnv } from "../../netlify/functions/lib/storage/index.mjs";
import { _clearTenantCache } from "../../netlify/functions/lib/tenant.mjs";
import customersHandler, {
  boardProjectCustomer,
  boardProjectCustomers,
  customersListsEqual,
} from "../../netlify/functions/customers.mjs";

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

function req(method, url, { token = "tokA", body, headers: extra } = {}) {
  const headers = { Authorization: `Bearer ${token}`, ...(extra || {}) };
  if (body != null) headers["content-type"] = "application/json";
  return new Request(url, {
    method,
    headers,
    body: body != null ? JSON.stringify(body) : undefined,
  });
}
const asJson = async (res) => JSON.parse(await res.text());
const CUST_URL = "https://leelectrical.us/.netlify/functions/customers";

describe("boardProjectCustomer", () => {
  it("keeps id + parent links, drops phone/email/address", () => {
    const p = boardProjectCustomer({
      id: "17",
      name: "Child",
      businessName: "Child LLC",
      parentId: "16",
      parentName: "Parent",
      phone: "718-555-0100",
      email: "a@b.com",
      billingAddress: "1 Main",
      addr: "1 Main",
    });
    expect(p).toEqual({
      id: "17",
      name: "Child",
      businessName: "Child LLC",
      parentId: "16",
      parentName: "Parent",
    });
  });
});

describe("customersListsEqual", () => {
  it("detects identical vs changed", () => {
    const a = [{ id: "1", name: "A" }];
    expect(customersListsEqual(a, [{ id: "1", name: "A" }])).toBe(true);
    expect(customersListsEqual(a, [{ id: "1", name: "B" }])).toBe(false);
  });
});

describe("customers handler board projection + identical write", () => {
  it("empty-q GET returns board projection with ETag / 304", async () => {
    const customers = [
      {
        id: "17",
        name: "Child",
        businessName: "Child LLC",
        parentId: "16",
        phone: "718-555-0100",
        email: "c@x.com",
        billingAddress: "9 Oak",
      },
    ];
    await asJson(
      await customersHandler(
        req("POST", CUST_URL, { body: { op: "set", customers, updated: "t" } })
      )
    );
    const get1 = await customersHandler(req("GET", CUST_URL));
    expect(get1.status).toBe(200);
    const body = await asJson(get1);
    expect(body.view).toBe("board");
    expect(body.customers[0].phone).toBeUndefined();
    expect(body.customers[0].parentId).toBe("16");
    expect(body.customers[0].id).toBe("17");
    const etag = get1.headers.get("etag");
    expect(etag).toBeTruthy();
    const get2 = await customersHandler(
      req("GET", CUST_URL, { headers: { "if-none-match": etag } })
    );
    expect(get2.status).toBe(304);
  });

  it("identical set does not bump ts", async () => {
    const customers = [{ id: "1", name: "Ada", phone: "1" }];
    const first = await asJson(
      await customersHandler(
        req("POST", CUST_URL, { body: { op: "set", customers, updated: "a" } })
      )
    );
    expect(first.ok).toBe(true);
    const ts1 = first.ts;
    const second = await asJson(
      await customersHandler(
        req("POST", CUST_URL, { body: { op: "set", customers, updated: "b" } })
      )
    );
    expect(second.noop).toBe(true);
    expect(second.ts).toBe(ts1);
  });

  it("?q= still returns rich matches; ?view=full returns full index", async () => {
    const customers = [
      {
        id: "34",
        name: "Avraham Drizin",
        businessName: "Avraham Drizin",
        phone: "718-555-0100",
        email: "a@d.com",
      },
    ];
    await customersHandler(
      req("POST", CUST_URL, { body: { op: "set", customers, updated: "t" } })
    );
    const q = await asJson(
      await customersHandler(req("GET", CUST_URL + "?q=drizin"))
    );
    expect(q.customers[0].phone).toBe("718-555-0100");
    const full = await asJson(
      await customersHandler(req("GET", CUST_URL + "?view=full"))
    );
    expect(full.customers[0].email).toBe("a@d.com");
    expect(full.view).toBeUndefined();
  });

  it("boardProjectCustomers maps a list", () => {
    expect(boardProjectCustomers([{ id: "1", name: "A", phone: "x" }])).toEqual([
      { id: "1", name: "A", businessName: "A" },
    ]);
  });
});
