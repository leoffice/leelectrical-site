// White-label seed isolation — a new tenant must not inherit BLZ identity.
import { describe, expect, it } from "vitest";
import { buildAchAuthLetter } from "../src/lib/achAuth.js";
import { resolveTenantConfig, seedTenantConfig, LE_TENANT_SEED } from "../src/lib/tenantConfig.js";
import { DEFAULT_PROFILE, LE_PROFILE, mergeProfile } from "../src/lib/tenantProfile.js";

const LE_LEAKS = [
  /BLZ Electric/i,
  /LE Electrical/i,
  /Office@LeElectrical/i,
  /Levi Kumer/i,
  /11-2776676/,
  /Martin Dorkin/i,
  /blzelectric/i,
];

function blob(v) {
  return JSON.stringify(v);
}

describe("white-label seed isolation", () => {
  it("DEFAULT_PROFILE is unbranded", () => {
    const s = blob(DEFAULT_PROFILE);
    for (const re of LE_LEAKS) expect(s).not.toMatch(re);
    expect(DEFAULT_PROFILE.companyName).toBe("");
    expect(DEFAULT_PROFILE.owners).toEqual([]);
    expect(DEFAULT_PROFILE.depositBanks).toEqual([]);
  });

  it("LE_PROFILE keeps the flagship identity", () => {
    expect(LE_PROFILE.companyName).toBe("BLZ Electric Inc.");
    expect(LE_PROFILE.email).toMatch(/LeElectrical/i);
    expect(LE_PROFILE.owners[0].fullName).toMatch(/Levi/i);
  });

  it("mergeProfile of a new company does not fill BLZ gaps", () => {
    const p = mergeProfile({
      companyName: "Ace Plumbing Co.",
      email: "office@aceplumbing.example",
    });
    const s = blob(p);
    for (const re of LE_LEAKS) expect(s).not.toMatch(re);
    expect(p.companyName).toBe("Ace Plumbing Co.");
    expect(p.zelleInstructions).toMatch(/office@aceplumbing\.example/i);
    expect(p.owners).toEqual([]);
    expect(p.requisition.companyName).toBe("Ace Plumbing Co.");
    expect(p.ein).toBe("");
  });

  it("seedTenantConfig('acme') is empty; 'le' is the flagship", () => {
    const acme = seedTenantConfig("acme");
    expect(acme.internal).toBe(false);
    expect(acme.profile.companyName).toBe("");
    expect(blob(acme)).not.toMatch(/BLZ Electric/i);
    expect(blob(acme)).not.toMatch(/Levi Kumer/i);

    const le = seedTenantConfig("le");
    expect(le.internal).toBe(true);
    expect(le.profile.companyName).toBe(LE_TENANT_SEED.branding.companyName);
    expect(le.profile.email).toBe(LE_PROFILE.email);
  });

  it("resolveTenantConfig for a named tenant does not inherit LE Zelle / pay link", () => {
    const cfg = resolveTenantConfig(
      {
        tenantId: "ace",
        internal: false,
        plan: { tier: "free" },
        profile: { companyName: "Ace Plumbing Co.", email: "office@aceplumbing.example" },
      },
      { fallbackTenantId: "ace" }
    );
    expect(cfg.profile.companyName).toBe("Ace Plumbing Co.");
    expect(cfg.profile.zelleInstructions).toMatch(/aceplumbing/i);
    expect(cfg.profile.zelleInstructions).not.toMatch(/LeElectrical/i);
    expect(cfg.profile.payLinkBase).toBe("");
    expect(cfg.internal).toBe(false);
  });

  it("ACH auth letter without a company name does not say BLZ", () => {
    const letter = buildAchAuthLetter({ customerName: "Jane Doe", amountLabel: "$10.00" });
    expect(letter).toMatch(/Jane Doe/);
    expect(letter).not.toMatch(/BLZ Electric/i);
    expect(letter).toMatch(/the company/);
  });
});
