// Settings menu — one list drives section order and visibility.
//
// White-label starter (Levi 2026-10-12): customers, product items, calendar,
// reminders, history, company info/stats. Permits off. Banks/vendors later.
// Archive is hidden (not nav, not Settings). Restore stays on the job if needed.

export const SETTINGS_SECTIONS = [
  { id: "company", title: "Company" },
  { id: "products", title: "Products" },
  { id: "calendar", title: "Calendar" },
  { id: "payments", title: "Payments" },
  { id: "documents", title: "Documents" },
  { id: "features", title: "Features" },
  { id: "connections", title: "Connections" },
  { id: "special", title: "QuickBooks", module: "quickbooks" },
  { id: "estimateGen", title: "Estimate Generator", internal: true },
  { id: "checkPrint", title: "Check Print", internal: true },
  { id: "assistant", title: "AI Assistant", internal: true },
  { id: "agent", title: "Agent Access", internal: true },
  { id: "account", title: "Account" },
];

export function settingsSectionVisible(id, { internal = false, modules = {} } = {}) {
  const s = SETTINGS_SECTIONS.find((x) => x.id === id);
  if (!s) return false;
  if (s.internal && internal !== true) return false;
  if (s.module && internal !== true && modules[s.module] !== true) return false;
  return true;
}

export function settingsSectionOrder(id) {
  const i = SETTINGS_SECTIONS.findIndex((x) => x.id === id);
  return i === -1 ? 99 : i;
}

export function settingsSectionsForTenant({ internal = false, modules = {} } = {}) {
  return SETTINGS_SECTIONS.filter((s) => settingsSectionVisible(s.id, { internal, modules }));
}
