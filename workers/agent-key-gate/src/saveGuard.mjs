// A full-book save must not roll a record back to an older copy.
// The newer _savedAt wins. A record missing from the incoming book stays.

export function savedAtOf(record) {
  if (!record || typeof record !== "object") return 0;
  const n = Number(record._savedAt);
  return Number.isFinite(n) ? n : 0;
}

export function mergeNewerOverlay(stored, incoming) {
  const base = incoming && typeof incoming === "object" && !Array.isArray(incoming) ? incoming : {};
  const prev = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  const out = { ...base };
  let kept = 0;
  if (prev._auditLog && out._auditLog == null) out._auditLog = prev._auditLog;
  for (const [id, job] of Object.entries(prev)) {
    if (id === "_auditLog") continue;
    const next = out[id];
    if (next == null) {
      out[id] = job;
      kept += 1;
      continue;
    }
    if (savedAtOf(job) > savedAtOf(next)) {
      out[id] = job;
      kept += 1;
    }
  }
  return { ov: out, kept };
}

export function mergeNewerJobs(storedJobs, incomingJobs) {
  const prev = Array.isArray(storedJobs) ? storedJobs : [];
  const next = Array.isArray(incomingJobs) ? incomingJobs : [];
  const byId = new Map();
  for (const job of prev) {
    if (job && job.id != null) byId.set(String(job.id), job);
  }
  const seen = new Set();
  const jobs = [];
  let kept = 0;
  for (const job of next) {
    if (!job || job.id == null) {
      jobs.push(job);
      continue;
    }
    const id = String(job.id);
    seen.add(id);
    const stored = byId.get(id);
    if (stored && savedAtOf(stored) > savedAtOf(job)) {
      jobs.push(stored);
      kept += 1;
    } else {
      jobs.push(job);
    }
  }
  for (const [id, stored] of byId) {
    if (!seen.has(id)) {
      jobs.push(stored);
      kept += 1;
    }
  }
  return { jobs, kept };
}
