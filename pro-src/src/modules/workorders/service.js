import { submitBlockers } from "./rules.js";

function idOf(now) {
  return `wo-${now()}`;
}

/**
 * Work orders stay in this module.
 * No invoice numbers, prices, or payment fields.
 */
export function createWorkOrderService({ store, media, transcribe, crm, now = () => Date.now() }) {
  function requireOrder(tenantId, id) {
    const order = store.get(tenantId, id);
    if (!order) throw new Error("Work order not found");
    return order;
  }

  return {
    async create({ tenantId, kind, sourceType, sourceId, roster }) {
      if (!tenantId) throw new Error("tenantId required");
      if (kind !== "service" && kind !== "estimate") throw new Error("kind must be service or estimate");
      const crmRow = await crm.resolve({ tenantId, sourceType, sourceId });
      const id = idOf(now);
      const order = {
        id,
        tenantId,
        kind,
        status: "open",
        crm: crmRow,
        roster: Array.isArray(roster) ? roster.map(String) : [],
        claimedBy: "",
        coworkers: [],
        clockIn: "",
        clockOut: "",
        workDone: "",
        voiceNoteId: "",
        media: [],
        events: [{ type: "created", at: now(), tenantId }],
        report: null,
      };
      store.save(order);
      return publicOrder(order);
    },

    get(tenantId, id) {
      const order = store.get(tenantId, id);
      return order ? publicOrder(order) : null;
    },

    async claim({ tenantId, id, name }) {
      const order = requireOrder(tenantId, id);
      const who = String(name || "").trim();
      if (!who) throw new Error("Name required");
      if (order.roster.length && !order.roster.includes(who)) {
        throw new Error("Pick a name from the list");
      }
      order.claimedBy = who;
      order.status = "claimed";
      order.events.push({ type: "claimed", at: now(), tenantId, name: who });
      store.save(order);
      return publicOrder(order);
    },

    async saveFields({ tenantId, id, clockIn, clockOut, coworkers, workDone }) {
      const order = requireOrder(tenantId, id);
      if (order.status === "submitted") throw new Error("Already submitted");
      if (clockIn !== undefined) order.clockIn = String(clockIn || "");
      if (clockOut !== undefined) order.clockOut = String(clockOut || "");
      if (coworkers !== undefined) {
        order.coworkers = (coworkers || []).map((n) => String(n)).filter(Boolean);
      }
      if (workDone !== undefined) order.workDone = String(workDone || "");
      store.save(order);
      return publicOrder(order);
    },

    async addMedia({ tenantId, id, role, bytes, mime, filename, transcript, bucket = "durable" }) {
      const order = requireOrder(tenantId, id);
      if (order.status === "submitted") throw new Error("Already submitted");
      if (!["photo", "video", "voice"].includes(role)) throw new Error("Bad media role");
      const stored = await media.put({ bucket, bytes, mime, filename });
      let text = "";
      if (role === "voice" || role === "video") {
        text = await transcribe.transcribe({ mime, transcript, filename, bytes });
      }
      const item = {
        id: stored.id,
        role,
        mime: stored.mime,
        filename: stored.filename,
        size: stored.size,
        bucket: stored.bucket,
        transcript: text,
        originalId: "",
        derivedFrom: "",
      };
      order.media.push(item);
      if (role === "voice") order.voiceNoteId = item.id;
      store.save(order);
      return { order: publicOrder(order), media: item };
    },

    /** Marked-up copy is a new object. The original stays. */
    async addMarkup({ tenantId, id, originalId, bytes, mime, filename }) {
      const order = requireOrder(tenantId, id);
      const original = order.media.find((m) => m.id === originalId && m.role === "photo");
      if (!original) throw new Error("Original photo not on this work order");
      const stored = await media.put({
        bucket: original.bucket,
        bytes,
        mime: mime || original.mime,
        filename: filename || `markup-${original.filename}`,
      });
      const item = {
        id: stored.id,
        role: "photo",
        mime: stored.mime,
        filename: stored.filename,
        size: stored.size,
        bucket: stored.bucket,
        transcript: "",
        originalId,
        derivedFrom: originalId,
        markup: true,
      };
      original.markupId = item.id;
      order.media.push(item);
      store.save(order);
      return { order: publicOrder(order), media: item, original };
    },

    async submit({ tenantId, id }) {
      const order = requireOrder(tenantId, id);
      if (order.status === "submitted") throw new Error("Already submitted");
      const blockers = submitBlockers({
        kind: order.kind,
        items: order.media.filter((m) => !m.markup),
        who: order.claimedBy,
        workDone: order.workDone.trim(),
      });
      if (blockers.length) {
        const err = new Error(blockers[0]);
        err.blockers = blockers;
        throw err;
      }
      order.status = "submitted";
      order.events.push({ type: "submitted", at: now(), tenantId, name: order.claimedBy });
      order.report = officeReport(order);
      store.save(order);
      return publicOrder(order);
    },

    officeReport(tenantId, id) {
      const order = requireOrder(tenantId, id);
      if (!order.report) return null;
      return order.report;
    },
  };
}

function officeReport(order) {
  return {
    audience: "office",
    tenantId: order.tenantId,
    id: order.id,
    kind: order.kind,
    customerName: order.crm.customerName,
    address: order.crm.address,
    claimedBy: order.claimedBy,
    coworkers: order.coworkers,
    clockIn: order.clockIn,
    clockOut: order.clockOut,
    workDone: order.workDone,
    media: order.media.map((m) => ({
      id: m.id,
      role: m.role,
      mime: m.mime,
      transcript: m.transcript || "",
      originalId: m.originalId || "",
      markup: Boolean(m.markup),
    })),
    pricing: null,
  };
}

function publicOrder(order) {
  return {
    id: order.id,
    tenantId: order.tenantId,
    kind: order.kind,
    status: order.status,
    crm: order.crm,
    roster: order.roster,
    claimedBy: order.claimedBy,
    coworkers: order.coworkers,
    clockIn: order.clockIn,
    clockOut: order.clockOut,
    workDone: order.workDone,
    voiceNoteId: order.voiceNoteId,
    media: order.media.map((m) => ({ ...m })),
    events: order.events.map((e) => ({ ...e })),
    report: order.report,
    link: `/wo/${encodeURIComponent(order.tenantId)}/${encodeURIComponent(order.id)}`,
  };
}

export function createMemoryStore() {
  const rows = new Map();
  const key = (tenantId, id) => `${tenantId}:${id}`;
  return {
    save(order) {
      if (!order.tenantId) throw new Error("tenantId required");
      rows.set(key(order.tenantId, order.id), order);
    },
    get(tenantId, id) {
      return rows.get(key(tenantId, id)) || null;
    },
  };
}
