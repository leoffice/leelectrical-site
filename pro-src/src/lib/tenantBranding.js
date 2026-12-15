// Branding resolution — the single place that turns a tenant_config into the
// strings and images the app renders.
//
// Before this existed, every PDF builder, email template and chrome surface
// carried its own copy of "BLZ Electric Inc." and friends. Four separate
// copies of the payment-instruction block had already drifted apart. Anything
// customer-visible should come from here.
//
// The PRODUCT brand (name, logo, "Powered by LE" wording) is also swappable —
// its defaults live in shared/productBrand.mjs and a tenant_config `product`
// block overrides them. Use productName() / productPoweredBy() below; never
// write the product name as a literal.
//
// Deliberately NOT config-driven (do not "fix" these):
//   - CANONICAL_ORIGIN in functionsBase.js — a hostname allowlist.
//   - LE_PRO_CONVO in chatConvo.js — a stable server storage key. Its VALUE
//     ("pro-levi") is data, not branding; changing it orphans chat history.
//   - The legacy tokens in shared/productBrand.mjs — they match notes on
//     records written before any rename.

import { resolveTenantConfig } from "./tenantConfig.js";

/** Module-level snapshot so non-React callers (PDF builders) can read it. */
let current = resolveTenantConfig(null);

const listeners = new Set();

/**
 * Subscribe to config changes.
 *
 * For modules that expose a live ESM binding (a plain string other modules
 * import directly) rather than a getter. Those cannot refresh themselves
 * lazily — an importer reading the binding before any of the module's own
 * functions have run would see a stale value. Subscribing removes that
 * ordering dependency. Returns an unsubscribe function.
 */
export function onTenantConfigChange(fn) {
  listeners.add(fn);
  fn(current);
  return () => listeners.delete(fn);
}

/** Called by TenantProvider once config resolves. */
export function setActiveTenantConfig(config) {
  if (!config) return;
  current = config;
  for (const fn of listeners) {
    try {
      fn(current);
    } catch {
      /* a bad subscriber must not break config propagation */
    }
  }
}

export function activeTenantConfig() {
  return current;
}

/**
 * Push a just-uploaded company logo into the live tenant snapshot so PDF /
 * email builders see it immediately — without waiting for a settings re-fetch.
 */
export function applyCompanyLogoToActiveConfig(logoDataUrl) {
  const next = logoDataUrl ? String(logoDataUrl) : "";
  const cfg = current || {};
  setActiveTenantConfig({
    ...cfg,
    profile: { ...(cfg.profile || {}), logoDataUrl: next },
    branding: {
      ...(cfg.branding || {}),
      logoUrl: next,
      logoDataUrl: next,
    },
  });
}

/**
 * Push the full company profile (Settings → Company) into the live tenant
 * snapshot so invoice / estimate / statement / requisition printouts use the
 * just-saved name, email, Zelle line, phone, address, etc. without a reload.
 */
export function applyCompanyProfileToActiveConfig(profile) {
  if (!profile || typeof profile !== "object") return;
  const cfg = current || {};
  const prev = cfg.profile || {};
  const nextProfile = { ...prev, ...profile };
  // Keep logo keys consistent with branding (logo may live on either side).
  const logo = nextProfile.logoDataUrl || "";
  if (logo) nextProfile.logoDataUrl = logo;
  setActiveTenantConfig({
    ...cfg,
    profile: nextProfile,
    branding: {
      ...(cfg.branding || {}),
      companyName: nextProfile.companyName || cfg.branding?.companyName || "",
      supportEmail: nextProfile.email || cfg.branding?.supportEmail || "",
      primaryColor: nextProfile.brandColor || cfg.branding?.primaryColor || "",
      logoUrl: logo || cfg.branding?.logoUrl || "",
      logoDataUrl: logo || cfg.branding?.logoDataUrl || "",
    },
  });
}

/**
 * COMPANY-shaped block for invoice / estimate / QBO PDF headers.
 * Replaces the duplicated COMPANY consts in invoicePdf.js and jobToQbDoc.js.
 */
export function tenantCompany(config = current) {
  const cfg = config || current || {};
  const p = cfg.profile || {};
  const b = cfg.branding || {};
  return {
    name: b.companyName || p.companyName || "",
    street: p.street || "",
    cityStateZip: p.cityStateZip || "",
    phone: p.phone || "",
    email: p.email || b.supportEmail || "",
    license: p.license || "",
  };
}

/** Standard Zelle payment line from a company mailbox (white-label default). */
export function defaultZelleInstructions(email) {
  const e = String(email || "").trim();
  return e ? `Zelle: Send payment to ${e}.` : "";
}

/**
 * Zelle line for invoices / estimates.
 * Uses the configured wording when set; otherwise builds it from the company email.
 * If the stored line still points at a different mailbox than the live company
 * email but matches the standard pattern, rewrite it to the current email so
 * Settings → Email always wins on print (demo + white-label).
 */
export function tenantZelleInstructions(config = current) {
  const p = config.profile || {};
  const email = tenantCompany(config).email || "";
  const raw = String(p.zelleInstructions || "").trim();
  if (!raw) return defaultZelleInstructions(email);
  // Standard pattern: "Zelle: Send payment to <addr>." — keep in sync with email.
  const m = raw.match(/^Zelle:\s*Send payment to\s+(.+?)\.?\s*$/i);
  if (m && email) {
    const listed = String(m[1] || "").trim();
    if (listed.toLowerCase() !== email.toLowerCase()) {
      return defaultZelleInstructions(email);
    }
  }
  return raw;
}

/** Address as the array shape jobToQbDoc/qbInvoicePdf want. */
export function tenantAddressLines(config = current) {
  const p = config.profile || {};
  return [p.street, p.cityStateZip].filter(Boolean);
}

/**
 * Payment instruction lines, built from the tenant's enabled methods.
 * One generator replacing the four hand-maintained copies.
 * Used by invoice/estimate PDFs, email "ways to pay", and pay-page side notes.
 */
export function tenantPaymentLines(config = current) {
  const p = config.profile || {};
  const methods = p.paymentMethods || {};
  const company = tenantCompany(config);
  const short = p.shortName || company.name || "us";
  const lines = [];
  if (methods.card !== false) {
    lines.push("-Card: Pay online with the secure link on this invoice (card processing fee may apply).");
  }
  if (methods.ach !== false) {
    lines.push(
      "-ACH / bank: Open the secure payment link — pay from checking (photo of a check auto-fills routing & account, or enter them yourself). No card fee."
    );
  }
  if (methods.zelle !== false) {
    const zelle = tenantZelleInstructions(config);
    if (zelle) lines.push(`-${zelle}`);
  }
  if (methods.venmo === true) {
    const h = String(p.venmoHandle || "").trim();
    if (h) lines.push(`-Venmo: Send payment to ${h}.`);
  }
  if (methods.cashapp === true) {
    const h = String(p.cashAppHandle || "").trim();
    if (h) {
      const tag = h.startsWith("$") ? h : `$${h.replace(/^\$/, "")}`;
      lines.push(`-Cash App: Send payment to ${tag}.`);
    }
  }
  if (methods.check !== false) {
    if (p.checkInstructions) {
      lines.push(`-${p.checkInstructions}`);
    } else {
      lines.push(
        `-Check: Make checks payable to "${company.name || short}" and mail them, or process a check photo in the secure payment link on this invoice.`
      );
    }
  }
  return lines;
}

/**
 * Whether a payment method is enabled on the profile (default true for legacy keys).
 * Venmo / Cash App default off until the tenant turns them on and sets a handle.
 */
export function paymentMethodEnabled(key, config = current) {
  const methods = (config.profile || {}).paymentMethods || {};
  if (key === "venmo" || key === "cashapp") return methods[key] === true;
  return methods[key] !== false;
}

/** Destination strings for alternate rails (Zelle / Venmo / Cash App). */
export function tenantAltPayHandles(config = current) {
  const p = config.profile || {};
  const company = tenantCompany(config);
  const methods = p.paymentMethods || {};
  const out = [];
  if (methods.zelle !== false) {
    const handle = String(p.zelleHandle || "").trim() || company.email || "";
    if (handle) out.push({ id: "zelle", label: "Zelle", handle, line: `Send payment to ${handle}` });
  }
  if (methods.venmo === true) {
    const handle = String(p.venmoHandle || "").trim();
    if (handle) out.push({ id: "venmo", label: "Venmo", handle, line: `Send to ${handle}` });
  }
  if (methods.cashapp === true) {
    const raw = String(p.cashAppHandle || "").trim();
    if (raw) {
      const handle = raw.startsWith("$") ? raw : `$${raw.replace(/^\$/, "")}`;
      out.push({ id: "cashapp", label: "Cash App", handle, line: `Send to ${handle}` });
    }
  }
  return out;
}

/**
 * Short trading name for prose and sign-offs — "BLZ Electric", not
 * "BLZ Electric Inc.". Customer-facing copy uses the short form; only document
 * headers use the legal name from tenantCompany().
 */
export function tenantShortName(config = current) {
  const p = config.profile || {};
  return p.shortName || tenantCompany(config).name || "";
}

/** Sign-off used in customer emails / SMS, e.g. "— BLZ Electric". */
export function tenantSignOff(config = current) {
  const name = tenantShortName(config);
  return name ? `— ${name}` : "";
}

/* ── PRODUCT BRAND ─────────────────────────────────────────────────────────
 * Defaults from shared/productBrand.mjs, overridable per tenant. Every UI,
 * email and document reference goes through these — a rename is one value.
 */

/** Product name, e.g. "LE Pro". Never hard-code this string. */
export function productName(config = current) {
  return config.product?.name || "";
}

/** Short umbrella mark, e.g. "LE". */
export function productShortName(config = current) {
  return config.product?.shortName || "";
}

/** The mark under the tenant's brand on emails/documents, e.g. "Powered by LE". */
export function productPoweredBy(config = current) {
  return config.product?.poweredBy || "";
}

/** Product logo src — an explicit override, else the bundled default asset. */
export function productLogoUrl(config = current) {
  const explicit = config.product?.logoUrl;
  if (explicit) return explicit;
  const file = config.product?.logoFile || "";
  if (!file) return "";
  const base =
    (typeof import.meta !== "undefined" && import.meta.env?.BASE_URL) || "/app/pro/";
  return base + file;
}

/** Display company name, safe for alt text and headings. */
export function tenantName(config = current) {
  return tenantCompany(config).name || "";
}

/** Support / office email for customer-facing copy. */
export function tenantSupportEmail(config = current) {
  const b = config.branding || {};
  const p = config.profile || {};
  return b.supportEmail || p.email || "";
}

/** Calendar account for Google Calendar links + sync copy. */
export function tenantCalendarAccount(config = current) {
  return config.profile?.calendarAccount || "";
}

/** Address for the sidebar / pay-page sub-line, e.g. "Brooklyn, NY". */
export function tenantLocality(config = current) {
  const cityStateZip = config.profile?.cityStateZip || "";
  // "Brooklyn, NY 11213" -> "Brooklyn, NY"
  return cityStateZip.replace(/\s+\d{5}(-\d{4})?$/, "").trim();
}

/**
 * App chrome strings: what the sidebar and lock screen show.
 * `product` comes from the product brand, so a rename flows through here too.
 */
export function tenantChrome(config = current) {
  const name = tenantName(config);
  const locality = tenantLocality(config);
  return {
    product: productName(config),
    companyName: name,
    logoAlt: name || "Company logo",
    subtitle: [name, locality].filter(Boolean).join(" · "),
    primaryColor: config.branding?.primaryColor || "#2d8a3e",
    logoUrl: config.branding?.logoUrl || "",
  };
}
