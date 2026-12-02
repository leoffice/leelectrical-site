/** Brand is config. No drawn logos. Swap the object to rebrand. */

export const LE_BRAND = {
  key: "le",
  tenantId: "le",
  name: "LE Electrical",
  officeLabel: "Office",
  accent: "#0f172a",
  roster: ["Carlos", "Fernando", "Mike", "Office"],
};

export function brandFor(key) {
  if (!key || key === "le") return LE_BRAND;
  return {
    key: String(key),
    tenantId: String(key),
    name: String(key),
    officeLabel: "Office",
    accent: "#0f172a",
    roster: [],
  };
}
