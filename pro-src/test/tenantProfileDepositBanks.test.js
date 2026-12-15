import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROFILE,
  LE_PROFILE,
  depositBanksFromProfile,
  mergeProfile,
  normalizeDepositBanks,
} from "../src/lib/tenantProfile.js";

describe("tenantProfile deposit banks", () => {
  it("keeps LE deposit banks on the flagship seed only", () => {
    expect(LE_PROFILE.depositBanks).toEqual([
      "Martin Dorkin",
      "Wells Fargo",
      "BLZ Chase",
    ]);
    expect(DEFAULT_PROFILE.depositBanks).toEqual([]);
  });

  it("mergeProfile keeps custom deposit banks", () => {
    const p = mergeProfile({ depositBanks: ["Bank A", "Bank B"] });
    expect(p.depositBanks).toEqual(["Bank A", "Bank B"]);
  });

  it("normalizeDepositBanks accepts newlines and commas", () => {
    expect(normalizeDepositBanks("A\nB, C")).toEqual(["A", "B", "C"]);
  });

  it("depositBanksFromProfile keeps an empty list empty (no BLZ fill)", () => {
    expect(depositBanksFromProfile({ depositBanks: [] })).toEqual([]);
  });

  it("LE profile still carries the flagship banks", () => {
    expect(depositBanksFromProfile(LE_PROFILE)).toEqual(LE_PROFILE.depositBanks);
  });
});
