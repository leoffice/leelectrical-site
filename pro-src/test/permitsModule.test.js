/**
 * Permits / Applications module — architecture boundary + feature flag +
 * meter application + functionalities lock-in.
 *
 * Acceptance (LEPRO_UNIVERSAL_ARCHIVE_AND_PERMITS_MODULE_SPEC §2):
 *  - modular surface behind per-tenant flag
 *  - OFF by default on all plan tiers
 *  - no nav / route when off
 *  - switch-on via moduleOverrides only (no rebuild)
 */
import { describe, it, expect } from "vitest";
import {
  MODULE_KEY,
  isPermitsEnabled,
  CONED_STAGES,
  CONED_STAGE_LABELS,
  DOB_STAGES,
  STAGE_BUCKETS,
  buildPermitBoard,
  isActionNeeded,
  createPermitRecord,
  createPermitEvent,
  appendPermitEvent,
  jobPermitHealth,
  normalizeAgency,
  METER_APPLICATION_OPTIONS,
  METER_APPLICATION_VALUES,
  isValidMeterApplication,
  meterApplicationLabel,
  getMeterApplication,
  recordMeterApplication,
  jobPatchMeterApplication,
  FUNCTIONALITIES_LOCK_IN,
  LEARNED_SKILLS_REMOVED,
  functionalitiesLockInSeed,
  lockInDoneCount,
  lockInTotalCount,
  lockInProgressPct,
  isLockInDone,
} from "../src/modules/permits/index.js";
import {
  LE_TENANT_SEED,
  resolveTenantConfig,
  resolveModules,
} from "../src/lib/tenantConfig.js";
import { isRouteAllowed, visibleNavItems } from "../src/lib/tenantNav.js";

describe("permits module boundary", () => {
  it("exports stable MODULE_KEY", () => {
    expect(MODULE_KEY).toBe("permits");
  });

  it("is enabled for LE seed, off for white-label full", () => {
    const le = resolveTenantConfig(LE_TENANT_SEED);
    expect(isPermitsEnabled(le)).toBe(true);
    expect(isRouteAllowed("/permits", le)).toBe(true);
    const wl = resolveTenantConfig({
      tenantId: "acme",
      internal: false,
      plan: { tier: "full" },
    });
    expect(isPermitsEnabled(wl)).toBe(false);
    expect(isRouteAllowed("/permits", wl)).toBe(false);
    expect(isRouteAllowed("/applications", wl)).toBe(false);
    expect(visibleNavItems(wl).some((i) => i.module === "permits")).toBe(false);
  });

  it("plan tiers leave permits off (override path only)", () => {
    for (const tier of ["free", "pro", "full"]) {
      expect(resolveModules({ plan: { tier } }).permits).toBe(false);
    }
    expect(
      resolveModules({ plan: { tier: "pro" }, moduleOverrides: { permits: true } }).permits
    ).toBe(true);
  });

  it("switch-on later: override alone surfaces nav + route without rebuild", () => {
    const off = resolveTenantConfig({
      tenantId: "acme",
      internal: false,
      plan: { tier: "full" },
      moduleOverrides: {},
    });
    expect(isPermitsEnabled(off)).toBe(false);
    expect(isRouteAllowed("/permits", off)).toBe(false);

    const on = resolveTenantConfig({
      tenantId: "acme",
      internal: false,
      plan: { tier: "full" },
      moduleOverrides: { permits: true },
    });
    expect(isPermitsEnabled(on)).toBe(true);
    expect(isRouteAllowed("/permits", on)).toBe(true);
    expect(visibleNavItems(on).some((i) => i.to === "/permits")).toBe(true);
  });

  it("public API exposes stages + board + model (integration surface)", () => {
    expect(CONED_STAGES).toContain("final_checklist_wait");
    expect(CONED_STAGES).toContain("at_risk");
    expect(CONED_STAGE_LABELS.final_checklist_wait).toMatch(/checklist/i);
    expect(DOB_STAGES).toContain("permit_issued");
    expect(STAGE_BUCKETS).toEqual(
      expect.arrayContaining(["Open", "Waiting-on-us", "Scheduled", "At-risk", "Passed", "Terminal"])
    );
    expect(typeof buildPermitBoard).toBe("function");
    expect(typeof isActionNeeded).toBe("function");
    expect(typeof createPermitRecord).toBe("function");
  });
});

describe("permit model (§3.4)", () => {
  it("createPermitRecord attaches one-to-one job link + agency normalize", () => {
    const p = createPermitRecord({
      jobId: "J-9",
      agency: "city",
      primaryKey: "B01327979",
      addressNormalized: "417 Winthrop St",
    });
    expect(p.jobId).toBe("J-9");
    expect(p.agency).toBe("dob");
    expect(p.primaryKey).toBe("B01327979");
    expect(p.source).toBe("manual");
    expect(p.events).toEqual([]);
    expect(normalizeAgency("con-ed")).toBe("coned");
  });

  it("appendPermitEvent is append-only and caps trail", () => {
    let p = createPermitRecord({ agency: "coned", primaryKey: "MC-1" });
    const ev = createPermitEvent({
      eventType: "coned.final_inspection_scheduled",
      rawSourceRef: "msg-1",
      parsedFields: { dateTime: "2026-07-21T10:30:00" },
    });
    p = appendPermitEvent(p, ev);
    expect(p.events).toHaveLength(1);
    expect(p.events[0].eventType).toBe("coned.final_inspection_scheduled");
    expect(() => createPermitEvent({})).toThrow(/eventType/);
  });

  it("jobPermitHealth rolls up worst health + blocking", () => {
    const h = jobPermitHealth([
      { health: "ok", blocksCloseout: false, stageBucket: "Open" },
      { health: "at-risk", blocksCloseout: false, stageBucket: "At-risk" },
      { health: "blocked-by-us", blocksCloseout: true, stageBucket: "Waiting-on-us" },
    ]);
    expect(h.health).toBe("blocked-by-us");
    expect(h.hasBlockingPermit).toBe(true);
    expect(h.count).toBe(3);
  });
});

describe("meter application (4 options)", () => {
  it("has exactly four options with stable values", () => {
    expect(METER_APPLICATION_OPTIONS).toHaveLength(4);
    expect(METER_APPLICATION_VALUES).toEqual([
      "not_required",
      "not_needed",
      "new_meter",
      "new_application",
    ]);
    expect(METER_APPLICATION_OPTIONS.map((o) => o.label)).toEqual([
      "Not required",
      "Not needed for this job",
      "A new meter",
      "A new application",
    ]);
  });

  it("validates values and labels", () => {
    expect(isValidMeterApplication("new_meter")).toBe(true);
    expect(isValidMeterApplication("nope")).toBe(false);
    expect(meterApplicationLabel("new_application")).toBe("A new application");
  });

  it("records selection with timestamp", () => {
    const rec = recordMeterApplication("not_required", {
      at: "2026-07-31T12:00:00.000Z",
    });
    expect(rec).toEqual({
      value: "not_required",
      label: "Not required",
      setAt: "2026-07-31T12:00:00.000Z",
      source: "manual",
    });
  });

  it("rejects invalid values on record", () => {
    expect(() => recordMeterApplication("bogus")).toThrow(/Invalid/);
  });

  it("jobPatchMeterApplication writes paperwork.coned and mirrors permit", () => {
    const job = {
      id: "j1",
      paperwork: { coned: { enabled: true, caseNumber: "MC-1" } },
      permits: [
        { id: "p1", agency: "coned", primaryKey: "MC-1", currentStage: "layout_issued" },
        { id: "p2", agency: "dob", primaryKey: "B0123" },
      ],
    };
    const patch = jobPatchMeterApplication(job, "new_meter", {
      at: "2026-07-31T15:00:00.000Z",
    });
    expect(patch.paperwork.coned.enabled).toBe(true);
    expect(patch.paperwork.coned.meterApplication.value).toBe("new_meter");
    expect(patch.paperwork.coned.meterApplication.label).toBe("A new meter");
    expect(patch.permits).toHaveLength(2);
    expect(patch.permits[0].meterApplication.value).toBe("new_meter");
    expect(patch.permits[1].meterApplication).toBeUndefined();
  });

  it("getMeterApplication reads from paperwork or permit list", () => {
    expect(getMeterApplication(null)).toBe(null);
    const fromPw = getMeterApplication({
      paperwork: {
        coned: {
          meterApplication: {
            value: "not_needed",
            label: "Not needed for this job",
            setAt: "x",
          },
        },
      },
    });
    expect(fromPw.value).toBe("not_needed");

    const fromList = getMeterApplication({
      permits: [
        {
          agency: "coned",
          meterApplication: { value: "new_application", label: "A new application" },
        },
      ],
    });
    expect(fromList.value).toBe("new_application");
  });
});

describe("functionalities to lock in checklist", () => {
  it("seeds remaining skills only — learned removed from the board", () => {
    const seed = functionalitiesLockInSeed();
    // 11 remaining to-teach · 4 learned (app, inquiry, meter, create-case)
    expect(seed).toHaveLength(11);
    expect(seed.every((i) => i.status === "to_build")).toBe(true);
    expect(seed.find((i) => i.id === 1)).toBeUndefined();
    expect(seed.find((i) => i.id === 7)).toBeUndefined();
    expect(seed.find((i) => i.id === 8)).toBeUndefined();
    expect(seed.find((i) => i.id === 15)).toBeUndefined();
    expect(seed.find((i) => i.id === 2)).toBeTruthy();
    // Totals include learned for progress scale
    expect(lockInTotalCount()).toBe(15);
    expect(lockInDoneCount()).toBe(4);
  });

  it("scale reflects what's working (create-case + inquiry learned)", () => {
    expect(LEARNED_SKILLS_REMOVED.map((s) => s.id).sort((a, b) => a - b)).toEqual([1, 7, 8, 15]);
    expect(LEARNED_SKILLS_REMOVED.find((s) => s.id === 15)?.title).toMatch(/Submit a Case/i);
    expect(LEARNED_SKILLS_REMOVED.find((s) => s.id === 7)?.title).toMatch(/inquiry/i);
    expect(lockInProgressPct()).toBe(27); // 4/15
  });

  it("preserves L1 / POE / Con Edison notes on key remaining items", () => {
    const byId = Object.fromEntries(FUNCTIONALITIES_LOCK_IN.map((i) => [i.id, i]));
    expect(byId[3].notes).toMatch(/L1/);
    expect(byId[10].notes).toMatch(/10:00/);
    expect(byId[14].notes).toMatch(/Con Edison/);
    expect(byId[1]).toBeUndefined();
    expect(byId[7]).toBeUndefined();
    expect(byId[8]).toBeUndefined();
  });
});
