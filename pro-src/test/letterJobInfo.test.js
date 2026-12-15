import { describe, expect, it } from "vitest";
import { LETTER_TYPES, createLetterDraft, letterAttachmentFromUpload } from "../src/lib/letterDraft.js";
import {
  attachLetterToDocPatch,
  letterDefaultOnForKind,
  letterHydratePatch,
  letterPdfUrl,
  letterQboAttachPayload,
  listJobInfoLetters,
  mergeAttachmentRows,
  persistLetterPatch,
} from "../src/lib/letterJobInfo.js";

function approvedDraft() {
  const type = LETTER_TYPES.find((t) => t.id === "work_confirmation");
  const draft = createLetterDraft({
    type,
    job: { serviceAddress: "292 Bedford Avenue", customer: "292 Bedford LLC" },
    answers: {
      address: "292 Bedford Avenue, Brooklyn NY",
      insured: "292 Bedford LLC",
      workDescription: "electrical inspection of apartment 19",
    },
  });
  draft.status = "approved";
  return draft;
}

describe("letterHydratePatch", () => {
  it("copies letters onto a slim job and leaves a real empty list alone", () => {
    const draft = approvedDraft();
    const att = letterAttachmentFromUpload(draft, { url: "https://x/l.pdf", name: "Letter.pdf" });
    const full = { letterDrafts: [draft], attachments: [att] };
    expect(letterHydratePatch({ id: "j1", _listProjection: true }, full)).toEqual({
      letterDrafts: [draft],
      attachments: [att],
    });
    expect(letterHydratePatch({ letterDrafts: [], attachments: [] }, full)).toEqual({});
    expect(letterHydratePatch({ letterDrafts: [draft] }, full).letterDrafts).toBeUndefined();
    expect(letterHydratePatch({ letterDrafts: [draft] }, full).attachments).toEqual([att]);
  });
});

describe("mergeAttachmentRows", () => {
  it("appends new rows and updates an existing letter by letterId without duplicating", () => {
    const draft = approvedDraft();
    const first = letterAttachmentFromUpload(draft, { url: "https://x/old.pdf", name: "Letter.pdf" });
    const next = letterAttachmentFromUpload(draft, { url: "https://x/new.pdf", name: "Letter.pdf" });
    const extra = { id: "att-2", name: "Panel", url: "https://x/p.jpg" };
    const merged = mergeAttachmentRows([first, extra], [next]);
    expect(merged).toHaveLength(2);
    expect(merged[0].url).toBe("https://x/new.pdf");
    expect(merged[1].id).toBe("att-2");
  });
});

describe("persistLetterPatch", () => {
  it("upserts the draft and stamps attach-to-invoice so Job Information can show it", () => {
    const draft = approvedDraft();
    const att = letterAttachmentFromUpload(draft, { url: "https://x/l.pdf", name: "Letter.pdf" });
    const job = { id: "j1", attachments: [{ id: "old", name: "Old", url: "https://x/1" }] };
    const patch = persistLetterPatch(job, { draft, attachment: att, attachKind: "invoice" });
    expect(patch.letterDrafts).toHaveLength(1);
    expect(patch.letterDrafts[0].id).toBe(draft.id);
    expect(patch.letterDrafts[0].attachToInvoice).toBe(true);
    expect(patch.attachments).toHaveLength(2);
    expect(patch.attachments.some((a) => a.letterId === draft.id && a.url === "https://x/l.pdf")).toBe(true);
  });

  it("keeps existing attachments when only the draft is saved (PDF upload still pending)", () => {
    const draft = approvedDraft();
    const job = { attachments: [{ id: "old", name: "Old", url: "https://x/1" }] };
    const patch = persistLetterPatch(job, { draft, attachKind: "estimate" });
    expect(patch.letterDrafts[0].attachToEstimate).toBe(true);
    expect(patch.attachments).toBeUndefined();
  });
});

describe("listJobInfoLetters", () => {
  it("lists drafts with PDF url and orphan letter PDFs that have no draft", () => {
    const draft = approvedDraft();
    draft.attachToInvoice = true;
    const att = letterAttachmentFromUpload(draft, { url: "https://x/l.pdf", name: "Work confirmation.pdf" });
    const orphan = {
      id: "orphan",
      letterId: "letter-orphan",
      name: "Load letter.pdf",
      url: "https://x/o.pdf",
      mime: "application/pdf",
      letterStatus: "draft",
    };
    const job = { letterDrafts: [draft], attachments: [att, orphan] };
    const rows = listJobInfoLetters(job);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: draft.id,
      name: draft.typeLabel,
      status: "approved",
      attachToInvoice: true,
      url: "https://x/l.pdf",
    });
    expect(rows[1]).toMatchObject({
      id: "letter-orphan",
      name: "Load letter",
      status: "draft",
      url: "https://x/o.pdf",
    });
    expect(letterPdfUrl(job, draft.id)).toBe("https://x/l.pdf");
  });
});

describe("attachLetterToDocPatch + QBO payload", () => {
  it("flags the draft and attachment for the chosen document", () => {
    const draft = approvedDraft();
    const att = letterAttachmentFromUpload(draft, { url: "https://x/l.pdf", name: "Letter.pdf" });
    const job = { id: "j1", invoiceNo: "LE-2725", letterDrafts: [draft], attachments: [att] };
    const patch = attachLetterToDocPatch(job, draft.id, "invoice");
    expect(patch.letterDrafts[0].attachToInvoice).toBe(true);
    expect(patch.attachments[0].attachToInvoice).toBe(true);
    const qbo = letterQboAttachPayload({ ...job, ...patch }, listJobInfoLetters({ ...job, ...patch })[0], "invoice");
    expect(qbo.type).toBe("attach_to_invoice");
    expect(qbo.payload.invoiceNo).toBe("LE-2725");
    expect(qbo.payload.url).toBe("https://x/l.pdf");
  });

  it("skips QBO attach when there is no PDF url or no document number", () => {
    const draft = approvedDraft();
    const job = { id: "j1", letterDrafts: [draft] };
    const row = listJobInfoLetters(job)[0];
    expect(letterQboAttachPayload(job, row, "invoice")).toBeNull();
    expect(letterQboAttachPayload({ ...job, invoiceNo: "1" }, row, "invoice")).toBeNull();
  });
});

describe("letterDefaultOnForKind", () => {
  it("keeps approved letters on when no attach flag is set", () => {
    expect(letterDefaultOnForKind({ letterStatus: "approved" }, "invoice")).toBe(true);
    expect(letterDefaultOnForKind({ letterStatus: "draft" }, "invoice")).toBe(false);
  });

  it("only pre-checks the document the letter was attached to", () => {
    const flags = { letterStatus: "approved", attachToInvoice: true };
    expect(letterDefaultOnForKind(flags, "invoice")).toBe(true);
    expect(letterDefaultOnForKind(flags, "estimate")).toBe(false);
    expect(letterDefaultOnForKind({ letterStatus: "approved", attachToEstimate: true }, "estimate")).toBe(true);
  });
});
