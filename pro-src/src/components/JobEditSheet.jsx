// Edit job title + service address; archive / delete with confirm.
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useStore } from "../state/store.jsx";
import Sheet, { Fld } from "./Sheet.jsx";
import ServiceAddressField from "./ServiceAddressField.jsx";
import { DeleteConfirmSheet } from "./JobSheets.jsx";
import { jobsAtSameAddress } from "../lib/customerHierarchy.js";
import { sortJobs } from "../lib/stages.js";
import { fmtAmountDue, openBalance } from "../lib/customers.js";
import { fmt$ } from "../lib/format.js";
import { deleteDocLabel } from "../lib/deleteDoc.js";
import Toggle from "./Toggle.jsx";
import { isOnPermitTracker, setPermitTrackerPatch } from "../lib/permitTrackerSeed.js";

export default function JobEditSheet({ job, fromCust = "", onClose }) {
  const { jobs, events, api, patchAndSave, showToast } = useStore();
  const nav = useNavigate();
  const [title, setTitle] = useState(job.title || "");
  const [serviceAddress, setServiceAddress] = useState(job.serviceAddress || job.address || "");
  const [apartment, setApartment] = useState(job.apartment || "");
  const [permitTracker, setPermitTracker] = useState(
    () => !!(job.permitTracker === true || isOnPermitTracker(job))
  );
  const [confirm, setConfirm] = useState(null); // 'archive' | 'delete'

  const sameAddr = sortJobs(jobsAtSameAddress(jobs, job).filter((j) => j.id !== job.id));

  const save = () => {
    // Instant UI — local apply + close; network retries in background.
    const base = {
      title: title.trim(),
      serviceAddress: serviceAddress.trim(),
      address: serviceAddress.trim(),
      apartment: apartment.trim(),
      permitTracker: !!permitTracker,
    };
    // Save + turn on permit tracker → job appears on Permits tab (Levi 2026-08-05).
    const mid = { ...job, ...base };
    const trackerPatch = permitTracker
      ? setPermitTrackerPatch(mid, true)
      : { paperwork: { coned: { enabled: false }, dob: { enabled: false } } };
    void patchAndSave(job.id, {
      ...base,
      ...trackerPatch,
      paperwork: {
        ...(trackerPatch.paperwork || {}),
      },
    });
    showToast(
      permitTracker ? "Job info saved — on permit tracker" : "Job info saved"
    );
    onClose();
  };

  const goBack = () => {
    if (fromCust) nav("/customer/" + encodeURIComponent(fromCust));
    else nav("/");
  };

  const archive = () => {
    void patchAndSave(job.id, { _archived: true });
    showToast("Archived");
    onClose();
    goBack();
  };

  const remove = () => {
    void patchAndSave(job.id, { _deleted: true });
    showToast("Removed from app");
    onClose();
    goBack();
  };

  const openJob = (j) => {
    onClose();
    const parts = ["fold=1"];
    if (fromCust) parts.push("from=" + encodeURIComponent(fromCust));
    nav("/job/" + j.id + "?" + parts.join("&"));
  };

  if (confirm === "archive") {
    return (
      <DeleteConfirmSheet
        title="Archive this job?"
        note="Moves to Settings → Archive — restore anytime. QuickBooks stays unchanged."
        confirmLabel="Archive"
        onClose={() => setConfirm(null)}
        onConfirm={archive}
      />
    );
  }

  if (confirm === "delete") {
    return (
      <DeleteConfirmSheet
        title={"Remove " + deleteDocLabel(job) + "?"}
        note="This deletes the ENTIRE job from your dashboard (not just one field). QuickBooks stays unchanged."
        confirmLabel="Delete entire job"
        typeToConfirm="DELETE"
        onClose={() => setConfirm(null)}
        onConfirm={remove}
      />
    );
  }

  return (
    <Sheet title="Edit job information" onClose={onClose}>
      <Fld label="Job title">
        <input className="input" aria-label="Job title" value={title} onChange={(e) => setTitle(e.target.value)} />
      </Fld>
      <ServiceAddressField
        job={job}
        jobs={jobs}
        events={events}
        value={serviceAddress}
        onChange={setServiceAddress}
        onApartmentChange={setApartment}
        suggestAddresses={api.suggestAddresses?.bind(api)}
        testId="job-edit-service"
        hint="Stays on this invoice/estimate only — not the customer billing address"
      />
      <Fld label="Apartment / unit">
        <input className="input" aria-label="Apartment / unit" value={apartment} onChange={(e) => setApartment(e.target.value)} placeholder="Optional" />
      </Fld>

      <div
        className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 mb-3"
        data-testid="job-edit-permit-tracker"
        data-no-card-open
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-800">Permit tracker</div>
            <p className="text-[11px] text-slate-500 font-semibold leading-snug mt-0.5">
              On Save, add this job to the Permits tab with the service address. Email updates fill in later.
            </p>
          </div>
          <Toggle
            on={permitTracker}
            label="Permit tracker"
            onChange={setPermitTracker}
          />
        </div>
      </div>

      {sameAddr.length ? (
        <div className="mt-4 mb-3">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-2">
            Other jobs at this address ({sameAddr.length})
          </p>
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 snap-x" data-testid="job-edit-same-addr">
            {sameAddr.map((j) => {
              const due = openBalance(j);
              const isEst = !!(j.estimateNo && !j.invoiceNo);
              const tone = isEst
                ? "border-slate-200 bg-slate-50"
                : j.paid || due <= 0.01
                  ? "border-emerald-200 bg-emerald-50"
                  : "border-red-200 bg-red-50";
              const label = j.invoiceNo
                ? "Inv #" + j.invoiceNo
                : j.estimateNo
                  ? "Est #" + j.estimateNo
                  : j.title || "Job";
              return (
                <button
                  key={j.id}
                  type="button"
                  className={`snap-start shrink-0 w-[72%] max-w-[240px] rounded-xl border px-3 py-2.5 text-left ${tone}`}
                  onClick={() => openJob(j)}
                  data-testid={"job-edit-sibling-" + j.id}
                >
                  <div className="text-xs font-bold text-slate-800 truncate">{label}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {isEst
                      ? j.title || "Estimate"
                      : j.paid
                        ? "Paid"
                        : fmtAmountDue(j) || fmt$(due) || "—"}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="flex gap-2 mt-2" data-testid="job-edit-actions">
        <button type="button" className="btn-brand flex-1 min-h-[44px] text-sm" onClick={save} data-testid="job-edit-save">
          Save
        </button>
        <button
          type="button"
          className="btn-ghost flex-1 min-h-[44px] text-sm border border-slate-200"
          onClick={() => setConfirm("archive")}
          data-testid="job-edit-archive"
        >
          Archive
        </button>
        <button
          type="button"
          className="btn-ghost flex-1 min-h-[44px] text-sm border-2 border-red-400 bg-red-50 text-red-800 font-bold"
          onClick={() => setConfirm("delete")}
          data-testid="job-edit-delete"
        >
          Delete job
        </button>
      </div>
    </Sheet>
  );
}