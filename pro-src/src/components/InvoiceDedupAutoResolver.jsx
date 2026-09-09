// Silently remove 100% duplicate invoices (same #, date, amount) — no prompt.
import { useEffect, useRef } from "react";
import { useStoreData } from "../state/store.jsx";
import {
  dismissInvoicePair,
  invoiceDedupRemovalPatch,
  planExactInvoiceAutoDedup,
} from "../lib/invoiceDedup.js";
import { anySheetOpen } from "../lib/sheetRegistry.js";

export default function InvoiceDedupAutoResolver() {
  const { jobs, loading, patchAndSave } = useStoreData();
  const resolved = useRef(new Set());

  useEffect(() => {
    if (loading) return;
    // Skip while a payment/reminder card owns the screen (Levi 2026-09-04).
    if (anySheetOpen()) return;
    const actions = planExactInvoiceAutoDedup(jobs);
    const patch = invoiceDedupRemovalPatch();
    for (const act of actions) {
      const key = act.invoiceNo + "|" + act.dropId;
      if (resolved.current.has(key)) continue;
      resolved.current.add(key);
      dismissInvoicePair(act.invoiceNo, act.keepId, act.dropId);
      // Must use force tombstone — plain _deleted is cleared for any invoice #.
      patchAndSave(act.dropId, patch).catch(() => {});
    }
  }, [jobs, loading, patchAndSave]);

  return null;
}