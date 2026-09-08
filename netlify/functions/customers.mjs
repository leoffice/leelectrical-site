import { getStore } from "./lib/storage/index.mjs";
import { resolveTenant } from "./lib/tenant.mjs";
import { searchCustomerIndex } from "./lib/customerSearch.mjs";
import { conditionalJson, optionsResponse, jsonResponse } from "./lib/etag.mjs";

// Customer index for the Pro app New Job smart search (task #49) + QB contact
// prefill (QuickBooks customer info). Host push may include optional fields:
//   { name, id, businessName, personName, phone, email, billingAddress }
//   GET             -> { customers:[board projection], updated, ts }  (ETag / 304)
//   GET ?view=full  -> full rows (phone/email/addr) for rare callers
//   GET ?q=drizin   -> { customers:[...top 12 matches], ts }  (ETag / 304) — rich
//   GET ?id=34      -> { customer:{...}|null, ts }
//   POST {op:"set", customers:[...], updated}   (host push)
//
// Empty-q GET used to always return a fresh 332KB body (no ETag, no-store).
// That forced a new array identity on every poll → Customers board rebuilt
// ~4k jobs × ~1.2k customers on the main thread and typing froze (Levi 2026-09-08).
// Board projection keeps id + parent links only (~hierarchy needs); rich fields
// stay on ?q= / ?id= / ?view=full.
const KEY = "customers-v1";

function json(o, status = 200) {
  return new Response(JSON.stringify(o), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type,authorization,if-none-match",
    },
  });
}

async function load(store) {
  return (await store.get(KEY, { type: "json", consistency: "strong" })) ||
    { customers: [], updated: "", ts: 0 };
}

/** Compact row for Customers board hierarchy — no phone/email/address bloat. */
export function boardProjectCustomer(c) {
  if (!c || typeof c !== "object") return c;
  const id = c.id;
  const name = String(c.name || c.businessName || "").trim();
  const businessName = String(c.businessName || c.name || "").trim();
  const out = { id, name, businessName };
  const parentId = String(c.parentId || "").trim();
  if (parentId) out.parentId = parentId;
  const parentName = String(c.parentName || "").trim();
  if (parentName) out.parentName = parentName;
  return out;
}

export function boardProjectCustomers(customers) {
  return (Array.isArray(customers) ? customers : []).map(boardProjectCustomer);
}

/** Fingerprint for identical-write detection (skip ETag bump on redundant host push). */
export function customersContentFingerprint(customers) {
  try {
    return JSON.stringify(Array.isArray(customers) ? customers : []);
  } catch {
    return null;
  }
}

export function customersListsEqual(a, b) {
  const fa = customersContentFingerprint(a);
  const fb = customersContentFingerprint(b);
  return fa != null && fb != null && fa === fb;
}

export default async (req) => {
  if (req.method === "OPTIONS") return optionsResponse();
  const tenant = await resolveTenant(req);
  if (tenant == null) return json({ ok: false, error: "unauthenticated" }, 401);
  const store = getStore("customers", tenant);

  if (req.method === "POST") {
    let b = {};
    try { b = await req.json(); } catch (e) {}
    if (b.op === "set" && Array.isArray(b.customers)) {
      const prev = await load(store);
      // Identical content → no-op (keep ETag / skip board invalidation).
      if (customersListsEqual(prev.customers, b.customers)) {
        return json({ ok: true, count: (prev.customers || []).length, noop: true, ts: prev.ts });
      }
      const next = {
        customers: b.customers,
        updated: b.updated || "",
        ts: Date.now(),
      };
      await store.setJSON(KEY, next);
      return json({ ok: true, count: b.customers.length, ts: next.ts });
    }
    return json({ ok: false, error: "unknown op" });
  }

  const doc = await load(store);
  const url = new URL(req.url);
  const id = (url.searchParams.get("id") || "").trim();
  if (id) {
    const customer = (doc.customers || []).find((c) => String(c.id) === id) || null;
    // Single-row lookups stay no-store (tiny); no board rebuild risk.
    return jsonResponse({ customer, ts: doc.ts }, { cache: "no-store" });
  }
  const q = (url.searchParams.get("q") || "").trim();
  if (q) {
    const customers = searchCustomerIndex(doc.customers, q, 12);
    return conditionalJson(req, { customers, ts: doc.ts }, {
      prefix: `custq-${q.toLowerCase()}-`,
      ts: doc.ts,
    });
  }
  const view = (url.searchParams.get("view") || "board").toLowerCase();
  if (view === "full") {
    return conditionalJson(req, doc, { prefix: "custf", ts: doc.ts });
  }
  const projected = {
    customers: boardProjectCustomers(doc.customers),
    updated: doc.updated || "",
    ts: doc.ts,
    view: "board",
  };
  return conditionalJson(req, projected, { prefix: "custb", ts: doc.ts });
};
