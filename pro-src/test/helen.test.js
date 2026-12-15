import { describe, expect, it } from "vitest";
import { deviceDialHref, prettyPhone, toE164 } from "../src/lib/helen.js";

describe("helen phone helpers", () => {
  it("toE164 accepts 10-digit, 1+10, and +1", () => {
    expect(toE164("718-594-1850")).toBe("+17185941850");
    expect(toE164("17185941850")).toBe("+17185941850");
    expect(toE164("+17185941850")).toBe("+17185941850");
    expect(toE164("219")).toBe("");
    expect(toE164("")).toBe("");
  });

  it("prettyPhone formats US", () => {
    expect(prettyPhone("3203857608")).toBe("(320) 385-7608");
  });

  it("deviceDialHref is tel: E.164", () => {
    expect(deviceDialHref("(219) 614-0913")).toBe("tel:+12196140913");
    expect(deviceDialHref("nope")).toBe("");
  });
});
