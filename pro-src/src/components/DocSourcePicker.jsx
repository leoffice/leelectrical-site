// Submenu — pick local LE Pro PDF/email or QuickBooks file.
// When QuickBooks is off in Settings, only local is offered (or auto-picked).
import React, { useEffect } from "react";
import Sheet, { Opt } from "./Sheet.jsx";
import { docKindLabel, sourcePickerPrompt } from "../lib/docSource.js";
import { productName } from "../lib/tenantBranding.js";
import { useTenantConfig } from "../state/tenant.jsx";
import { isQuickbooksDocEnabled } from "../lib/qboEnabled.js";
import { useAppSettings } from "../lib/appSettings.js";

export default function DocSourcePicker({ title, prompt, kind, onPick, onBack }) {
  const config = useTenantConfig();
  const appSettings = useAppSettings();
  // Docs path only, per document kind — sync can stay on while this is off.
  const qboDocsOn = isQuickbooksDocEnabled(kind, config);
  // re-read when feature flag flips (useAppSettings triggers re-render)
  void appSettings.quickbooks;
  void appSettings.quickbooksInvoices;
  void appSettings.quickbooksEstimates;
  const word = docKindLabel(kind);
  const product = productName(config);

  // Local-only docs: skip the picker and go straight to local.
  // Do not leave an "Opening…" sheet up — that stuck the send window
  // when QuickBooks send/view is off (Levi 2026-10-09).
  useEffect(() => {
    if (!qboDocsOn) onPick?.("local");
  }, [qboDocsOn]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!qboDocsOn) return null;

  return (
    <Sheet title={title} onClose={onBack}>
      <p className="text-sm text-slate-500 mb-3">{prompt || sourcePickerPrompt()}</p>
      <Opt
        icon="📄"
        title={"Local " + word}
        note={`${product} PDF built from this job`}
        onClick={() => onPick("local")}
        data-testid="doc-source-local"
      />
      <Opt
        icon="📗"
        title={"QuickBooks " + word}
        note="Uses the file in QuickBooks Online"
        onClick={() => onPick("qbo")}
        data-testid="doc-source-qbo"
      />
    </Sheet>
  );
}