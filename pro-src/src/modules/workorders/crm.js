/**
 * CRM adapter. LE Pro is the first implementation.
 * Rove is a later swap — same shape, no LE billing calls.
 */

export function createLeProCrm(lookup) {
  return {
    id: "le-pro",
    async resolve({ tenantId, sourceType, sourceId }) {
      if (!tenantId) throw new Error("tenantId required");
      if (sourceType !== "calendar" && sourceType !== "customer") {
        throw new Error("source must be calendar or customer");
      }
      const row = await lookup({ tenantId, sourceType, sourceId });
      if (!row) throw new Error("CRM record not found");
      return {
        tenantId,
        sourceType,
        sourceId: String(sourceId),
        title: String(row.title || row.name || "Work order"),
        customerName: String(row.customerName || row.name || ""),
        address: String(row.address || ""),
        whenLabel: String(row.whenLabel || ""),
      };
    },
  };
}

export function createRoveCrm() {
  return {
    id: "rove",
    async resolve() {
      throw new Error("Rove CRM is not connected in phase 1");
    },
  };
}
