// @vitest-environment jsdom
// Generated letters belong on Job Information (always visible, even when the
// rest of the job is folded) with Review + attach to estimate/invoice.
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import { J1, mockServer, renderApp } from "./helpers.jsx";
import { LETTER_TYPES, createLetterDraft, letterAttachmentFromUpload } from "../src/lib/letterDraft.js";

afterEach(() => {
  localStorage.clear();
  window.location.hash = "#/";
});

function approvedLetter() {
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

describe("job information letters", () => {
  it("shows a generated letter on Job information when the job is folded", async () => {
    const draft = approvedLetter();
    const att = letterAttachmentFromUpload(draft, {
      url: "https://x/docs?key=letter.pdf",
      name: "Work confirmation.pdf",
    });
    mockServer({
      jobs: [{ ...J1, letterDrafts: [draft], attachments: [...(J1.attachments || []), att] }],
    });
    renderApp("#/job/J-1");
    const card = await screen.findByTestId("job-info-card");
    const letters = within(card).getByTestId("job-info-letters");
    expect(letters).toHaveTextContent(/Work confirmation/i);
    expect(within(letters).getByTestId("job-info-letter-review")).toBeInTheDocument();
    expect(within(letters).getByTestId("job-info-letter-attach-invoice")).toBeInTheDocument();
    expect(within(letters).getByTestId("job-info-letter-attach-estimate")).toBeInTheDocument();
    // Folded job hides the below-the-fold attachments list.
    expect(screen.queryByTestId("attachments-list")).not.toBeInTheDocument();
  });

  it("Review opens the letter from Job information", async () => {
    const draft = approvedLetter();
    const att = letterAttachmentFromUpload(draft, {
      url: "https://x/docs?key=letter.pdf",
      name: "Work confirmation.pdf",
    });
    const srv = mockServer({
      jobs: [{ ...J1, letterDrafts: [draft], attachments: [...(J1.attachments || []), att] }],
    });
    const user = userEvent.setup();
    renderApp("#/job/J-1");
    const card = await screen.findByTestId("job-info-card");

    await user.click(within(card).getByTestId("job-info-letter-review"));
    expect(await screen.findByTestId("letter-q-hint")).toBeInTheDocument();
    expect(screen.getByTestId("letter-q-hint")).toHaveTextContent(/Job information/i);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("letter-q-hint")).not.toBeInTheDocument();
  });

  it("Invoice from Job information enqueues attach to the invoice", async () => {
    const draft = approvedLetter();
    const att = letterAttachmentFromUpload(draft, {
      url: "https://x/docs?key=letter.pdf",
      name: "Work confirmation.pdf",
    });
    const srv = mockServer({
      jobs: [{ ...J1, letterDrafts: [draft], attachments: [...(J1.attachments || []), att] }],
    });
    const user = userEvent.setup();
    renderApp("#/job/J-1");
    const card = await screen.findByTestId("job-info-card");
    await user.click(within(card).getByTestId("job-info-letter-attach-invoice"));
    await waitFor(() => expect(srv.enqueued("attach_to_invoice")).toHaveLength(1));
    const cmd = srv.enqueued("attach_to_invoice")[0];
    expect(cmd.payload.invoiceNo).toBe("251841");
    expect(cmd.payload.url).toBe("https://x/docs?key=letter.pdf");
    await waitFor(() =>
      expect(within(card).getByTestId("job-info-letter-attach-invoice")).toHaveTextContent(/On invoice/i)
    );
  });

  it("Estimate from Job information enqueues attach to the estimate", async () => {
    const draft = approvedLetter();
    const att = letterAttachmentFromUpload(draft, {
      url: "https://x/docs?key=letter.pdf",
      name: "Work confirmation.pdf",
    });
    const srv = mockServer({
      jobs: [{ ...J1, letterDrafts: [draft], attachments: [...(J1.attachments || []), att] }],
    });
    const user = userEvent.setup();
    renderApp("#/job/J-1");
    const card = await screen.findByTestId("job-info-card");
    await user.click(within(card).getByTestId("job-info-letter-attach-estimate"));
    await waitFor(() => expect(srv.enqueued("attach_to_estimate")).toHaveLength(1));
    const cmd = srv.enqueued("attach_to_estimate")[0];
    expect(cmd.payload.estimateNo).toBe("E-9");
    expect(cmd.payload.url).toBe("https://x/docs?key=letter.pdf");
    await waitFor(() =>
      expect(within(card).getByTestId("job-info-letter-attach-estimate")).toHaveTextContent(/On estimate/i)
    );
  });
});
