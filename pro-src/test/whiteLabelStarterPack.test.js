// White-label starter pack (Levi 2026-10-12): customers, products, calendar,
// reminders, history, company stats. Permits off. Archive hidden. LE unchanged.
import { describe, expect, it } from "vitest";
import {
  isModuleEnabled,
  LE_TENANT_SEED,
  resolveTenantConfig,
  seedTenantConfig,
} from "../src/lib/tenantConfig.js";
import { visibleNavItems } from "../src/lib/tenantNav.js";
import {
  featuresForTenant,
  mergeFeatures,
  STARTER_FEATURES,
} from "../src/lib/tenantProfile.js";
import { normalizeProductItems } from "../src/lib/productCatalog.js";
import { settingsSectionsForTenant } from "../src/lib/settingsMenu.js";

describe("white-label starter pack", () => {
  it("a new company gets Company stats on and Permits off", () => {
    const acme = resolveTenantConfig(seedTenantConfig("acme"), { fallbackTenantId: "acme" });
    expect(acme.internal).toBe(false);
    expect(isModuleEnabled(acme, "reports")).toBe(true);
    expect(isModuleEnabled(acme, "permits")).toBe(false);
    expect(isModuleEnabled(acme, "crew")).toBe(false);
    expect(isModuleEnabled(acme, "requisitions")).toBe(false);
    expect(isModuleEnabled(acme, "quickbooks")).toBe(false);
  });

  it("starter nav is customers, calendar, reminders, history, company, settings", () => {
    const acme = resolveTenantConfig(seedTenantConfig("acme"), { fallbackTenantId: "acme" });
    const labels = visibleNavItems(acme).map((i) => i.label);
    expect(labels).toEqual(["Customers", "Calendar", "Reminders", "History", "Company", "Settings"]);
    expect(labels).not.toContain("Permits");
    expect(labels).not.toContain("Archive");
    expect(labels).not.toContain("Time");
    expect(labels).not.toContain("Requisition");
  });

  it("LE nav still has Permits and the office tools", () => {
    const le = resolveTenantConfig(LE_TENANT_SEED);
    const labels = visibleNavItems(le).map((i) => i.label);
    expect(labels).toContain("Permits");
    expect(labels).toContain("Office");
    expect(labels).toContain("Dev");
    expect(labels).not.toContain("Archive");
  });

  it("starter features keep calendar, reminders, estimates, and pay methods", () => {
    const f = featuresForTenant({ internal: false });
    expect(f.calendar).toBe(true);
    expect(f.reminders).toBe(true);
    expect(f.estimates).toBe(true);
    expect(f.progressDashboard).toBe(true);
    expect(f.paymentCard).toBe(true);
    expect(f.paymentZelle).toBe(true);
    expect(f.paymentCheck).toBe(true);
    expect(f.quickbooks).toBe(false);
    expect(f.requisitions).toBe(false);
    expect(f.timeTracking).toBe(false);
    expect(f.aiAssistant).toBe(false);
    expect(f.subCompanies).toBe(false);
  });

  it("LE features stay full", () => {
    const f = featuresForTenant({ internal: true });
    expect(f.quickbooks).toBe(true);
    expect(f.requisitions).toBe(true);
    expect(f.timeTracking).toBe(true);
    expect(f.aiAssistant).toBe(true);
  });

  it("saved starter flags are not overwritten by LE defaults", () => {
    const f = mergeFeatures({ calendar: true, quickbooks: false }, { starter: true });
    expect(f.calendar).toBe(true);
    expect(f.quickbooks).toBe(false);
    expect(f.requisitions).toBe(STARTER_FEATURES.requisitions);
  });

  it("new tenant product list starts empty", () => {
    const acme = seedTenantConfig("acme");
    expect(normalizeProductItems(acme.profile.productItems)).toEqual([]);
  });

  it("Settings for a new company is Company / Products / Calendar / Payments first", () => {
    const ids = settingsSectionsForTenant({ internal: false, modules: { reports: true } }).map((s) => s.id);
    expect(ids.slice(0, 4)).toEqual(["company", "products", "calendar", "payments"]);
    expect(ids).not.toContain("archive");
    expect(ids).not.toContain("estimateGen");
    expect(ids).not.toContain("checkPrint");
    expect(ids).not.toContain("assistant");
    expect(ids).not.toContain("agent");
  });

  it("LE Settings still has Estimate Generator, Check Print, and Agent Access", () => {
    const ids = settingsSectionsForTenant({ internal: true, modules: { quickbooks: true } }).map((s) => s.id);
    expect(ids).toContain("estimateGen");
    expect(ids).toContain("checkPrint");
    expect(ids).toContain("assistant");
    expect(ids).toContain("agent");
    expect(ids).toContain("special");
    expect(ids).not.toContain("archive");
  });
});
