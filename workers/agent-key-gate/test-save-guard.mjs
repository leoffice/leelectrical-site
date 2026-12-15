import { mergeNewerOverlay, mergeNewerJobs } from "./src/saveGuard.mjs";

const stored = {
  a: { name: "new", _savedAt: 200 },
  b: { name: "only-stored", _savedAt: 50 },
  c: { name: "same", _savedAt: 10 },
  _auditLog: [{ n: 1 }],
};
const incoming = {
  a: { name: "old", _savedAt: 100 },
  c: { name: "incoming-same", _savedAt: 10 },
  d: { name: "only-incoming", _savedAt: 5 },
};
const merged = mergeNewerOverlay(stored, incoming);
if (merged.ov.a.name !== "new") throw new Error("older incoming rolled a job back");
if (merged.ov.b.name !== "only-stored") throw new Error("missing job was dropped");
if (merged.ov.c.name !== "incoming-same") throw new Error("equal timestamp did not keep the incoming copy");
if (merged.ov.d.name !== "only-incoming") throw new Error("new job was dropped");
if (!merged.ov._auditLog) throw new Error("audit log dropped");
if (merged.kept !== 2) throw new Error("kept count " + merged.kept);

const noStamp = mergeNewerOverlay({ a: { name: "stored", _savedAt: 5 } }, { a: { name: "blank" } });
if (noStamp.ov.a.name !== "stored") throw new Error("missing timestamp beat a saved copy");

const jobs = mergeNewerJobs(
  [{ id: "1", name: "new", _savedAt: 9 }, { id: "2", name: "kept" }],
  [{ id: "1", name: "old", _savedAt: 3 }, { id: "3", name: "added" }],
);
if (jobs.jobs.find((j) => j.id === "1").name !== "new") throw new Error("jobsdata rolled back");
if (!jobs.jobs.find((j) => j.id === "2")) throw new Error("omitted job dropped");
if (!jobs.jobs.find((j) => j.id === "3")) throw new Error("new job dropped");
if (jobs.kept !== 2) throw new Error("jobs kept " + jobs.kept);

console.log("save guard ok");
