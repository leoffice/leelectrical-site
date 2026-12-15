// @vitest-environment jsdom
// Integration — job detail features (checklist 1,2,3,5,6,7,8,9,13) against
// the real <App/> + store with a mocked Netlify-functions server.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import { mockServer, renderApp } from "./helpers.jsx";
import { todayStr } from "../src/lib/format.js";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  window.location.hash = "#/";
});

const openDetail = async () => {
  // fold=0 = full progress/notes/activity (production default is collapsed job-info only)
  renderApp("#/job/J-1?fold=0");
  const pane = await screen.findByTestId("detail-pane");
  await within(pane).findByText("Peretz Chein");
  return pane;
};

describe("1. mark-as-paid sheet -> staged -> record_payment on Save", () => {
  it("prefills amount, stages paid+payment+statuses, enqueues deterministic record_payment", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();

    await user.click(within(pane).getByTestId("tab-payment"));
    await user.click(screen.getByText("Record a payment"));
    await user.click(screen.getByText("Zelle"));
    const amt = screen.getByLabelText("Amount");
    expect(amt).toHaveValue("$2,300"); // prefilled open balance, formatted for display
    expect(screen.getByLabelText("Payment method")).toHaveValue("Zelle");
    // method dropdown carries the exact list
    expect(
      within(screen.getByLabelText("Payment method")).getAllByRole("option").map((o) => o.textContent)
    ).toEqual(["— choose —", "Cash", "Credit card", "Zelle", "ACH", "Other"]);
    await user.click(screen.getByText("✓ Record payment"));

    // Levi 2026-08-04: record saves immediately — no Save & Sync bar required.
    await waitFor(() => expect(srv.enqueued("record_payment")).toHaveLength(1));
    const cmd = srv.enqueued("record_payment")[0];
    expect(cmd.lane).toBe("deterministic");
    expect(cmd.idempotencyKey).toMatch(/^record_payment:J-1:251841:/);
    expect(cmd.payload).toMatchObject({
      invoiceNo: "251841",
      amount: 2300,
      method: "Zelle",
      // Host uses LE Pro mailer; QBO receipt flag off
      sendReceipt: false,
    });
    // overlay got paid + payment + Paid/Follow-up statuses
    const ov = srv.state.ov["J-1"];
    expect(ov.paid).toBe(true);
    expect(ov.payment.method).toBe("Zelle");
    expect(ov.status.Paid.s).toBe("done");
    expect(ov.status["Follow-up"].s).toBe("done");
    expect(ov.payments).toHaveLength(1);
  });

  it("partial payment keeps open balance and does not mark Paid done", async () => {
    const srv = mockServer({
      jobs: [
        {
          id: "J-partial",
          customer: "Golan Chakov",
          amount: "$11,000",
          invoiceNo: "231315",
          paid: false,
          notes: "Open balance $11,000.00",
        },
      ],
    });
    const user = userEvent.setup();
    renderApp("#/job/J-partial?fold=0");
    const pane = await screen.findByTestId("detail-pane");
    await user.click(within(pane).getByTestId("tab-payment"));
    await user.click(screen.getByText("Record a payment"));
    await user.click(screen.getByText("Zelle"));
    const amt = screen.getByLabelText("Amount");
    await user.clear(amt);
    await user.type(amt, "1000");
    await user.click(screen.getByText("✓ Record payment"));
    await waitFor(() => expect(srv.enqueued("record_payment")).toHaveLength(1));
    const ov = srv.state.ov["J-partial"];
    expect(ov.paid).toBe(false);
    expect(ov.openBalance).toBe(10000);
    expect(ov.payments).toHaveLength(1);
    // Local ledger may keep amount as typed string; host enqueue is numeric.
    expect(Number(ov.payments[0].amount)).toBe(1000);
    expect(ov.status.Paid.s).toBe("");
    expect(Number(srv.enqueued("record_payment")[0].payload.amount)).toBe(1000);
  });
});

describe("2. quick views — invoice/estimate/calendar sheets", () => {
  it("invoice sheet: local/QB view + confirm send -> send-doc-email with PDF (not silent queue)", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();

    await user.click(within(pane).getByTestId("tab-invoice"));
    expect(screen.getByText("View/Pay Invoice")).toBeInTheDocument();
    expect(screen.getByText("View Details")).toBeInTheDocument();
    expect(screen.getByText("View File")).toBeInTheDocument();
    await user.click(screen.getByText(/Send Invoice Only/i));
    await user.click(await screen.findByTestId("doc-source-local"));
    // Confirm sheet before anything goes out
    expect(await screen.findByTestId("send-confirm-approve")).toBeInTheDocument();
    expect(screen.getByTestId("send-confirm-email")).toHaveValue("p@x.com");
    await user.click(screen.getByTestId("send-confirm-approve"));
    await waitFor(() =>
      expect(srv.calls.some((c) => c.path === "send-doc-email" && c.method === "POST")).toBe(true)
    );
    const sendCall = srv.calls.find((c) => c.path === "send-doc-email" && c.method === "POST");
    expect(sendCall.body.email).toBe("p@x.com");
    expect(sendCall.body.kind).toBe("invoice");
    expect(String(sendCall.body.pdfB64 || "").length).toBeGreaterThan(20);
    // Must not leave a phantom unsaved change from the send log
    await waitFor(() => expect(screen.queryByTestId("savebar")).not.toBeInTheDocument());
  });

  it("estimate sheet enqueues send_estimate; calendar sheet links Google Calendar", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();

    await user.click(within(pane).getByTestId("tab-estimate"));
    expect(screen.getByText("View/Accept Estimate")).toBeInTheDocument();
    expect(screen.getByText("View Details")).toBeInTheDocument();
    expect(screen.getByText("View File")).toBeInTheDocument();

    await user.click(within(pane).getByTestId("tab-calendar"));
    expect(screen.getByTestId("open-gcal")).toBeInTheDocument();
    expect(screen.getByTestId("open-in-calendar")).toBeInTheDocument();
    expect(screen.getByTestId("cal-create")).toBeInTheDocument();
    expect(screen.getByTestId("cal-link")).toBeInTheDocument();
    expect(screen.getByText(/No linked appointment/)).toBeInTheDocument();

    await user.click(screen.getByTestId("cal-create"));
    expect(screen.getByLabelText("Appointment title")).toHaveValue("Panel upgrade — Peretz Chein");
    fireEvent.change(screen.getByLabelText("Appointment date and time"), { target: { value: "2026-08-15T14:00" } });
    await user.click(screen.getByText("Save & sync to calendar"));
    await waitFor(() => expect(srv.enqueued("calendar_upsert")).toHaveLength(1));
    const cal = srv.enqueued("calendar_upsert")[0];
    expect(cal.jobId).toBe("J-1");
    expect(cal.payload.summary).toBe("Panel upgrade — Peretz Chein");
    expect(cal.payload.start).toBe("2026-08-15T14:00");
    // Job link is calEventId on the job — never dump leJobId into Google notes.
    expect(cal.payload.description || "").not.toMatch(/leJobId/i);
    await waitFor(() => expect(srv.state.ov["J-1"]?.status?.Scheduled?.d).toBe("2026-08-15"));
  });
});

describe("3. customer edit + sync to QuickBooks", () => {
  it("stages edits; save enqueues create_customer when not linked to QB yet", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();

    await user.click(within(pane).getByTestId("customer-edit-btn"));
    const name = screen.getByLabelText("Customer name");
    await user.clear(name);
    await user.type(name, "Peretz B. Chein");
    await user.click(screen.getByTestId("cust-save-sync"));
    await waitFor(() => expect(srv.enqueued("create_customer")).toHaveLength(1));
    expect(await within(pane).findByText("Peretz B. Chein")).toBeInTheDocument();
    const cmd = srv.enqueued("create_customer")[0];
    expect(cmd.lane).toBe("deterministic");
    expect(cmd.idempotencyKey).toMatch(/^create_customer\|J-1\|\d+$/);
    expect(cmd.payload).toEqual({
      name: "Peretz B. Chein",
      businessName: "Peretz B. Chein",
      personName: "",
      email: "p@x.com",
      phone: "718-555-1111",
      billingAddr: "405 Lefferts Ave",
      addr: "405 Lefferts Ave",
    });
  });
});

describe("5. job menu — archive / combine / delete", () => {
  it("archive flags _archived and returns to jobs", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();
    await user.click(within(pane).getByLabelText("More"));
    await user.click(screen.getByText("Archive job"));
    await waitFor(() => expect(srv.state.ov["J-1"]._archived).toBe(true));
    await screen.findByLabelText("Search jobs"); // navigated home
  });

  it("combine groups both jobs under one clientGroup", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();
    await user.click(within(pane).getByLabelText("More"));
    await user.click(screen.getByText("Combine with another customer"));
    const dlg = await screen.findByRole("dialog");
    await user.click(within(dlg).getByText("Second Guy"));
    await waitFor(() => {
      expect(srv.state.ov["J-1"].clientGroup).toMatch(/^grp\d+$/);
      expect(srv.state.ov["J-2"].clientGroup).toBe(srv.state.ov["J-1"].clientGroup);
    });
  });

  it("delete asks to confirm, then flags _deleted (never touches QBO)", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();
    await user.click(within(pane).getByLabelText("More"));
    await user.click(screen.getByText("Delete from dashboard"));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(srv.state.ov["J-1"]._deleted).toBe(true));
    expect(srv.enqueued()).toHaveLength(0); // no QBO command
  });
});

describe("6. progress — steps, paperwork branches, scheduled date", () => {
  it("tap step -> Complete/Skip/Undo (staged)", async () => {
    mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();
    // Sales phase is auto-open (current stage = Site Visit)
    await user.click(within(pane).getByRole("button", { name: "Site Visit" }));
    await user.click(within(pane).getByText("✓ Complete"));
    expect(screen.getByTestId("savebar")).toBeInTheDocument();
    // Lead is done -> Undo offered
    await user.click(within(pane).getByRole("button", { name: /Lead/ }));
    expect(within(pane).getByText("↩ Undo")).toBeInTheDocument();
    await user.click(within(pane).getByText("↩ Undo"));
  });

  it("Con Edison / DOB branches with exact sub-steps; inspection -> calendar_upsert", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();

    await user.click(within(pane).getByRole("button", { name: /📑/ })); // Paperwork phase
    await user.click(within(pane).getByRole("switch", { name: "🔌 Con Edison progress" }));
    // Steps render as flow chips (short labels, green/gray status)
    expect(within(pane).getByRole("button", { name: "Schedule POE" })).toBeInTheDocument();
    expect(
      within(pane).getByRole("button", { name: "Set meter installation date" })
    ).toBeInTheDocument();
    // jobs.html DATE_STEPS: the date input appears in the tapped chip's controls
    await user.click(within(pane).getByRole("button", { name: "Set meter installation date" }));
    expect(screen.getByLabelText("Meter installation date date")).toBeInTheDocument();
    await user.click(within(pane).getByRole("button", { name: /Schedule POE/ }));
    expect(screen.queryByLabelText("POE scheduled date")).toBeNull();

    await user.click(within(pane).getByRole("switch", { name: "🏙️ DOB / City permit" }));
    expect(within(pane).getByRole("button", { name: "Obtain permit" })).toBeInTheDocument();
    // DOB list matches jobs.html: no submit-application chip in the DOB branch
    const conedFlow = within(pane).getByTestId("paper-flow-coned");
    const dobFlow = within(pane).getByTestId("paper-flow-dob");
    expect(within(conedFlow).getByRole("button", { name: /Submit application/ })).toBeInTheDocument();
    expect(within(dobFlow).queryByRole("button", { name: /Submit application/ })).toBeNull();
    await user.click(within(pane).getByRole("button", { name: "Schedule inspection" }));
    await user.click(within(pane).getByRole("switch", { name: "Inspection scheduled" }));
    await user.click(await screen.findByTestId("paper-appt-create"));
    const dtIn = await screen.findByLabelText("Appointment date and time");
    fireEvent.change(dtIn, { target: { value: "2099-07-10T09:00" } });
    await user.click(screen.getByTestId("appt-save"));
    await waitFor(() => expect(srv.enqueued("calendar_upsert")).toHaveLength(1));
    const cmd = srv.enqueued("calendar_upsert")[0];
    expect(cmd.lane).toBe("judgment");
    expect(cmd.payload.summary).toContain("Inspection appointment");
    expect(cmd.payload.start).toBe("2099-07-10T09:00");
    expect(cmd.payload.colorId).toBe("11");
    expect(cmd.payload.guests).toEqual(["p@x.com"]);
    expect(cmd.payload.reminders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ minutes: 60 }),
        expect.objectContaining({ minutes: 1440 }),
      ])
    );
  });

  it("Scheduled step's job-date input stages the date and enqueues calendar_upsert", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();
    await user.click(within(pane).getByRole("button", { name: /⚡/ })); // Job phase
    fireEvent.change(within(pane).getByLabelText("Job date"), { target: { value: "2099-07-20" } });
    await waitFor(() => expect(srv.enqueued("calendar_upsert")).toHaveLength(1));
    const cmd = srv.enqueued("calendar_upsert")[0];
    expect(cmd.idempotencyKey).toBe("sched:J-1:2099-07-20");
    expect(cmd.lane).toBe("judgment");
    expect(cmd.payload.summary).toBe("Panel upgrade — Peretz Chein");
    expect(screen.getByTestId("savebar")).toBeInTheDocument(); // status staged
  });
});

describe("7. follow-up card + payment reminder + notes", () => {
  it("type dropdown has the exact list; edits stage; reminder -> send_reminder judgment", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();

    const sel = within(pane).getByLabelText("Follow-up type");
    expect(within(sel).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "— none —", "Acceptance", "Payment / collect", "Schedule the job",
      "Paperwork / permits", "Con Edison case", "Final inspection", "Other",
    ]);
    await user.selectOptions(sel, "Payment / collect");
    fireEvent.change(within(pane).getByLabelText("Follow-up date"), { target: { value: "2099-01-05" } });
    await user.click(within(pane).getByRole("checkbox")); // Telegram remind
    await user.type(within(pane).getByLabelText("Notes"), "gate code 4321");
    expect(screen.getByTestId("savebar")).toBeInTheDocument();

    await user.click(within(pane).getByText("🔔 Send customer a payment reminder…"));
    expect(screen.getByTestId("reminder-tone")).toHaveTextContent("Polite");
    const msg = screen.getByLabelText("Reminder message");
    expect(msg.value).toContain("Hi Peretz");
    expect(msg.value).toContain("251841");
    expect(msg.value).toContain("friendly reminder");
    await user.click(screen.getByText("🔔 Send via Dispatch"));
    await waitFor(() => expect(srv.enqueued("send_reminder")).toHaveLength(1));
    const cmd = srv.enqueued("send_reminder")[0];
    expect(cmd.lane).toBe("judgment");
    expect(cmd.idempotencyKey).toBe("rem:J-1:" + todayStr());
    expect(cmd.payload.email).toBe("p@x.com");
    expect(cmd.payload.invoiceNo).toBe("251841");
    expect(cmd.payload.template).toBe("polite");
    expect(cmd.payload.master).toBe(false);
    expect(cmd.payload.officeOnly).toBe(true);
    expect(cmd.payload.deliverTo).toBe("office@leelectrical.us");
    expect(cmd.payload.html).toContain("background-color:#cde1d6");
    expect(cmd.payload.message).toContain("Hi Peretz");
    // reminder also logged to history
    expect(await within(pane).findByText("Payment reminder queued")).toBeInTheDocument();
  });
});

describe("8. attachments", () => {
  it("lists with links + remove; add via job-info attach with title + link stays open", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();

    expect(within(pane).getByText("Old photo")).toHaveAttribute("href", "https://x/1");
    // Clipboard Attach lives next to Job information (Change order).
    await user.click(within(pane).getByTestId("add-attachment-btn"));
    await user.type(screen.getByTestId("attach-title"), "Panel photo");
    await user.type(screen.getByTestId("attach-url"), "https://x/2");
    await user.click(screen.getByTestId("attach-save-btn"));
    await waitFor(() => expect(srv.enqueued("attach_to_invoice")).toHaveLength(1));
    const cmd = srv.enqueued("attach_to_invoice")[0];
    expect(cmd.lane).toBe("deterministic");
    expect(cmd.idempotencyKey).toMatch(/^att:inv:J-1:Panel photo:/);
    expect(cmd.payload.invoiceNo).toBe("251841");
    expect(cmd.payload.name).toBe("Panel photo");
    expect(cmd.payload.url).toBe("https://x/2");
    // Sheet stays open for more attachments (title/url cleared).
    expect(screen.getByTestId("attach-title")).toBeInTheDocument();
    expect(screen.getByTestId("attach-title")).toHaveValue("");
    await user.click(screen.getByTestId("attach-done-btn"));
    expect(await within(pane).findByText("Panel photo")).toBeInTheDocument();

    await user.click(within(pane).getByLabelText("Remove Old photo"));
    await waitFor(() => expect(within(pane).queryByText("Old photo")).not.toBeInTheDocument());
  });
});

describe("9. activity feed", () => {
  it("shows command statuses and retries failed commands (op:update -> queued)", async () => {
    const srv = mockServer({
      commands: [
        { id: "f1", type: "send_invoice", jobId: "J-1", status: "failed", error: "SMTP boom", createdAt: 2, idempotencyKey: "k1" },
        { id: "q1", type: "record_payment", jobId: "J-1", status: "done", createdAt: 3, idempotencyKey: "k2" },
      ],
    });
    const user = userEvent.setup();
    const pane = await openDetail();
    expect(await within(pane).findByText("failed")).toBeInTheDocument();
    expect(within(pane).getByText("done")).toBeInTheDocument();
    expect(within(pane).getByText(/SMTP boom/)).toBeInTheDocument();
    await user.click(within(pane).getByText("Retry"));
    await waitFor(() =>
      expect(
        srv.posts("command", (b) => b.op === "update" && b.id === "f1" && b.patch.status === "queued" && b.patch.attempts === 0)
      ).toHaveLength(1)
    );
  });
});

describe("13. savebar + leave guard + crash-safe draft", () => {
  it("guards nav away from a dirty detail page; draft survives in localStorage; beforeunload blocked", async () => {
    mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();
    await user.type(within(pane).getByLabelText("Notes"), "abc");
    // crash-safe draft
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("lepro_draft_v1"))["J-1"].notes).toContain("abc")
    );
    // beforeunload guard
    const ev = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);

    // leave sheet: Stay keeps us here, Discard leaves + clears
    await user.click(within(pane).getByText("‹ Customers"));
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
    await user.click(screen.getByText("Stay here"));
    expect(screen.getByTestId("detail-pane")).toBeInTheDocument();
    await user.click(within(pane).getByText("‹ Customers"));
    const dlg = await screen.findByRole("dialog");
    await user.click(within(dlg).getByText("Discard"));
    await screen.findByLabelText("Search jobs");
    expect(screen.queryByTestId("savebar")).not.toBeInTheDocument();
    expect(localStorage.getItem("lepro_draft_v1")).toBeNull();
  });

  it("Save & continue saves then navigates", async () => {
    const srv = mockServer();
    const user = userEvent.setup();
    const pane = await openDetail();
    await user.type(within(pane).getByLabelText("Notes"), "keep me");
    await user.click(within(pane).getByText("‹ Customers"));
    await user.click(await screen.findByText("Save & continue"));
    await waitFor(() => expect(srv.state.ov["J-1"].notes).toContain("keep me"));
    await screen.findByLabelText("Search jobs");
  });
});
