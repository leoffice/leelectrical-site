/**
 * Permit + PermitEvent shapes (LEPRO_APPLICATIONS_TAB_SPEC.md §3.4).
 *
 * One permit record attaches to exactly one job (`jobId`). A job may hold
 * several permits (DOB filing + ConEd case). Events are append-only.
 */

/** @typedef {'dob'|'coned'|'city'} PermitAgency */

/**
 * Normalize agency to the board's two menus (city → dob).
 * @param {string} agency
 * @returns {'dob'|'coned'|string}
 */
export function normalizeAgency(agency) {
  const a = String(agency || "").toLowerCase();
  if (a === "city" || a === "dob" || a === "dob-now") return "dob";
  if (a === "coned" || a === "con-ed" || a === "energy") return "coned";
  return a || "coned";
}

/**
 * Build a blank permit shell for manual entry / first bind.
 * @param {{
 *   jobId?: string,
 *   agency?: string,
 *   primaryKey?: string,
 *   addressNormalized?: string,
 *   currentStage?: string,
 *   stageBucket?: string,
 *   health?: string,
 *   source?: 'email'|'poller'|'manual',
 *   id?: string,
 * }} [opts]
 */
export function createPermitRecord(opts = {}) {
  const now = new Date().toISOString();
  const agency = normalizeAgency(opts.agency || "coned");
  const primaryKey = String(opts.primaryKey || "").trim();
  const id =
    opts.id ||
    (primaryKey
      ? `permit-${agency}-${primaryKey}`
      : `permit-${agency}-${Date.now()}`);
  return {
    id,
    jobId: String(opts.jobId || ""),
    agency,
    primaryKey,
    filingSuffix: opts.filingSuffix || "",
    addressNormalized: String(opts.addressNormalized || ""),
    currentStage: opts.currentStage || "",
    stageBucket: opts.stageBucket || "Open",
    health: opts.health || "ok",
    nextAction: opts.nextAction || "",
    nextActionDate: opts.nextActionDate || "",
    source: opts.source || "manual",
    blocksCloseout: opts.blocksCloseout === true,
    events: Array.isArray(opts.events) ? opts.events : [],
    createdAt: opts.createdAt || now,
    updatedAt: opts.updatedAt || now,
  };
}

/**
 * Append-only PermitEvent.
 * @param {{
 *   eventType: string,
 *   rawSourceRef?: string,
 *   parsedFields?: object,
 *   createdAt?: string,
 * }} fields
 */
export function createPermitEvent(fields) {
  if (!fields || !fields.eventType) {
    throw new Error("PermitEvent requires eventType");
  }
  return {
    eventType: String(fields.eventType),
    rawSourceRef: String(fields.rawSourceRef || ""),
    parsedFields:
      fields.parsedFields && typeof fields.parsedFields === "object"
        ? { ...fields.parsedFields }
        : {},
    createdAt: fields.createdAt || new Date().toISOString(),
  };
}

/**
 * Attach an event to a permit (immutable — returns new record).
 * Caps trail at 40 events (same as ConEd brain).
 * @param {object} permit
 * @param {ReturnType<typeof createPermitEvent>} event
 */
export function appendPermitEvent(permit, event) {
  const base = permit && typeof permit === "object" ? permit : createPermitRecord();
  const events = [...(base.events || []), event].slice(-40);
  return {
    ...base,
    events,
    updatedAt: event.createdAt || new Date().toISOString(),
  };
}

/**
 * Job-level rollup: worst health + any blocking permit.
 * Spec §3.4 Job.permit_health.
 * @param {object[]} permits
 */
export function jobPermitHealth(permits = []) {
  const list = Array.isArray(permits) ? permits : [];
  let health = "ok";
  let hasBlocking = false;
  for (const p of list) {
    const h = String(p?.health || "ok");
    if (h === "blocked-by-us") {
      health = "blocked-by-us";
      hasBlocking = true;
    } else if (h === "at-risk" && health !== "blocked-by-us") {
      health = "at-risk";
    }
    if (p?.blocksCloseout === true) hasBlocking = true;
    const bucket = String(p?.stageBucket || "");
    if (bucket === "Waiting-on-us" || bucket === "At-risk") hasBlocking = true;
  }
  return {
    health,
    hasBlockingPermit: hasBlocking,
    count: list.length,
  };
}
