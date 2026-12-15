// Estimate send: choose which lines (especially the filing fee) are paid at
// 100% on the deposit invoice, instead of the default 50%.
// Levi 2026-11-20 — LE Chat.

import { parseAmount, fmt$ } from "./format.js";
import { lineAmount } from "./qboDoc.js";
import { progressBillLines } from "./progressBilling.js";

export const FILING_FEE_ITEM = "Service Upgrade:Filing permit";
export const USUAL_FILING_FEE = 1800;

/** A line that IS the filing fee — not a scope paragraph that merely mentions it. */
export function isFilingFeeLine(ln) {
  const name = String(ln?.itemName || ln?.item || "").toLowerCase();
  const desc = String(ln?.description || "").trim().toLowerCase();
  if (/filing\s*permit|filing\s*fee|permit\s*filing/.test(name)) return true;
  if (desc && desc.length < 90 && /^(filing\s*fees?|filing\s*permit|dob filing)\b/.test(desc)) return true;
  return false;
}

/** Explicit "pay this line at 100%" — missing / 50 does not lock the line. */
export function isFullPayLine(ln) {
  if (!ln) return false;
  if (ln.payFull === true || ln.payFull === 1 || ln.payFull === "1") return true;
  const raw = ln.depositPct != null && ln.depositPct !== "" ? ln.depositPct : ln.dp;
  return parseAmount(raw) >= 99.99;
}

export function namedEstimateLines(lines) {
  return (lines || []).filter((ln) => String(ln?.itemName || "").trim());
}

export function hasFilingFeeLine(lines) {
  return (lines || []).some(isFilingFeeLine);
}

/**
 * Stamp send-time choices onto estimate lines.
 * pcts aligns with namedEstimateLines (item or description present).
 * filingFee: { mode: "off"|"50"|"100", amount } — added only when no filing line yet.
 * Returns the same array reference when nothing changed.
 */
export function applyEstimateSendDeposit(lines, choice = {}) {
  const src = Array.isArray(lines) ? lines : [];
  const pcts = Array.isArray(choice.pcts) ? choice.pcts : [];
  const namedIdx = [];
  src.forEach((ln, i) => {
    if (String(ln?.itemName || "").trim()) namedIdx.push(i);
  });
  let changed = false;
  const next = src.map((ln) => ({ ...ln }));
  namedIdx.forEach((idx, i) => {
    const want = Number(pcts[i]);
    if (want !== 50 && want !== 100) return;
    const ln = next[idx];
    const full = want === 100;
    if (full && isFullPayLine(ln)) return;
    if (!full && !isFullPayLine(ln)) return;
    changed = true;
    if (full) {
      next[idx] = { ...ln, depositPct: 100, dp: 100, payFull: true };
    } else {
      const { depositPct, dp, payFull, ...rest } = ln;
      next[idx] = rest;
    }
  });
  const fee = choice.filingFee;
  const mode = String(fee?.mode || "off");
  if ((mode === "50" || mode === "100") && !next.some(isFilingFeeLine)) {
    const amount = parseAmount(fee.amount);
    if (amount > 0) {
      const pct = mode === "50" ? 50 : 100;
      next.push({
        itemName: FILING_FEE_ITEM,
        description: "Filing fees — DOB permit, utility paperwork, and inspections.",
        qty: 1,
        unitPrice: amount,
        amount,
        depositPct: pct,
        dp: pct,
        payFull: pct === 100,
      });
      changed = true;
    }
  }
  return changed ? next : src;
}

/** Scale deposit lines. Lines marked pay-in-full stay at 100%; the rest use fallback %. */
export function depositBillLines(lines, fallbackPct = 50) {
  const fallback = parseAmount(fallbackPct) || 50;
  return (lines || []).map((ln) => {
    const full = isFullPayLine(ln);
    const scaled = progressBillLines([ln], full ? 100 : fallback)[0] || ln;
    if (!full) return scaled;
    return { ...scaled, payFull: true, depositPct: 100, dp: 100, progressBilling: false };
  });
}

export function depositHasFullPayLine(lines) {
  return (lines || []).some(isFullPayLine);
}

export function filingFeeReady(filingFee, lines) {
  if (hasFilingFeeLine(lines)) return true;
  const mode = String(filingFee?.mode || "off");
  if (mode === "off" || mode === "") return true;
  return parseAmount(filingFee?.amount) > 0;
}

export function linePayLabel(ln) {
  const name = String(ln?.itemName || ln?.description || "Item").trim();
  return isFilingFeeLine(ln) ? "Filing fee — " + name : name;
}

export function linePayAmount(ln) {
  return fmt$(lineAmount(ln));
}
