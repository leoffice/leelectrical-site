// One-off: regenerate the 292 Bedford ECB affidavit through the live LE Pro
// letter engine (same modules as the 3 sample letterheads). Not emailed.
import { writeFileSync } from "node:fs";
import { LETTER_TYPES, createLetterDraft } from "../src/lib/letterDraft.js";
import { buildLetterheadPdf, letterPdfFileName } from "../src/lib/letterheadPdf.js";
import { setActiveTenantConfig } from "../src/lib/tenantBranding.js";
import { LE_TENANT_SEED } from "../src/lib/tenantConfig.js";

const profile = {
  ...LE_TENANT_SEED.profile,
  // Match the 3 LE Pro sample letterheads Levi just saw (Suite 297 on the bar).
  street: "383 Kingston Ave, Suite 297",
};

setActiveTenantConfig({
  ...LE_TENANT_SEED,
  profile,
  branding: {
    ...LE_TENANT_SEED.branding,
    companyName: "BLZ Electric Inc.",
  },
});

const type = LETTER_TYPES.find((t) => t.id === "general");
const job = {
  customer: "292 Bedford LLC",
  serviceAddress: "292 Bedford Avenue, Brooklyn, NY 11249",
  apartment: "19",
};

const body = [
  "I conducted an inspection at **292 Bedford Avenue, Brooklyn, NY 11249 (Apartment 19)** and reviewed ECB violation **39131178K**, issued November 23, 2024. The notice cited flickering lights, Ground Fault Circuit Interrupter (GFCI) requirements in the kitchen and bathroom, and an ungrounded strip with flexible wires.",
  "Upon investigation, the flickering lights are not caused by defective building electrical work. The condition is a utility-company issue. At the time of my visit, the lights were not flickering.",
  "The apartment has not been renovated and remains under the electrical code in effect at original occupancy, which did not require GFCI protection at those locations. The flexible wires (extension cords used as wiring) were removed. Because they were extension cords and not permanent wiring, no electrical permit is required for that removal.",
  "This letter is provided for the owner's records in connection with ECB **39131178K**. If you require further clarification or additional documentation, please do not hesitate to reach out.",
].join("\n\n");

const draft = createLetterDraft({
  type,
  job,
  itemName: "General letter",
  answers: {
    recipient: "To Whom It May Concern",
    reLine: "292 Bedford Avenue, Brooklyn, NY 11249, Apt 19 — ECB 39131178K",
    address: "292 Bedford Avenue, Brooklyn, NY 11249, Apt 19",
    body,
  },
});
draft.status = "approved";
draft.bodyText = body;

const bytes = buildLetterheadPdf({ draft });
const out =
  "/Users/levik/.hermes/shared/dob_permit_work/292_bedford/lepro_letters/292_Bedford_Apt19_ECB_39131178K_LE_Pro.pdf";
writeFileSync(out, bytes);
console.log(
  JSON.stringify(
    {
      out,
      bytes: bytes.length,
      fileName: letterPdfFileName(draft),
      typeId: draft.typeId,
      status: draft.status,
      reLine: draft.reLine,
      siteAddress: draft.siteAddress,
      pdfHead: String.fromCharCode(...bytes.slice(0, 8)),
    },
    null,
    2
  )
);
