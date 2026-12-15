// Tenant product / service catalogue — line items for estimates and invoices.
//
// White-label starter: each company builds its own list in Settings → Products.
// LE's priced catalogue stays in leQboCatalog.js and never seeds a new tenant.

export function normalizeProductItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i];
    if (!it || typeof it !== "object") continue;
    const name = String(it.name || it.Name || "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const rate = Number(it.rate ?? it.UnitPrice ?? it.unitPrice ?? it.price);
    out.push({
      id: String(it.id || it.Id || `item-${i}`).slice(0, 80),
      name,
      description: String(it.description || it.Description || "").trim(),
      rate: Number.isFinite(rate) ? rate : 0,
      type: String(it.type || it.Type || "Service").trim() || "Service",
    });
  }
  return out;
}

/** Tenant-owned items first; later lists fill gaps by name (QBO / LE seed). */
export function mergeProductCatalog(...lists) {
  return normalizeProductItems(lists.flatMap((list) => (Array.isArray(list) ? list : [])));
}

export function emptyProductItem() {
  return {
    id: `item-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: "",
    description: "",
    rate: 0,
    type: "Service",
  };
}
