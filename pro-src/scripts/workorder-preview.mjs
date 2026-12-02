/**
 * Local preview only. Does not mount inside LE Pro and does not touch billing.
 * Two buckets: durable (no expiry) and preview.
 * Bind: 127.0.0.1
 */
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LE_BRAND } from "../src/modules/workorders/brand.js";
import { createLeProCrm } from "../src/modules/workorders/crm.js";
import { createPassthroughTranscriber } from "../src/modules/workorders/transcribe.js";
import { createMemoryStore, createWorkOrderService } from "../src/modules/workorders/service.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "tmp", "workorders");
const buckets = {
  durable: join(root, "durable"),
  preview: join(root, "preview"),
};
mkdirSync(buckets.durable, { recursive: true });
mkdirSync(buckets.preview, { recursive: true });

const indexPath = join(root, "index.json");
const files = new Map();

function loadIndex() {
  if (!existsSync(indexPath)) return;
  const saved = JSON.parse(readFileSync(indexPath, "utf8"));
  for (const row of saved) files.set(row.id, row);
}

function saveIndex() {
  writeFileSync(indexPath, JSON.stringify([...files.values()], null, 2));
}

loadIndex();

const media = {
  id: "disk",
  async put({ bucket, bytes, mime, filename }) {
    if (!buckets[bucket]) throw new Error("bucket must be durable or preview");
    const id = `${bucket}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const body = Buffer.from(bytes);
    const path = join(buckets[bucket], id);
    writeFileSync(path, body);
    const row = { id, bucket, mime, filename: filename || "file", path, size: body.length };
    files.set(id, row);
    saveIndex();
    return row;
  },
  async get(id) {
    const row = files.get(id);
    if (!row) return null;
    return { ...row, body: readFileSync(row.path) };
  },
};

const FIXTURES = {
  "cal-100": {
    title: "Service call",
    customerName: "Preview Customer",
    name: "Preview Customer",
    address: "1 Preview Street, Brooklyn NY",
    whenLabel: "Today",
  },
  "cus-100": {
    title: "Estimate visit",
    customerName: "Preview Customer",
    name: "Preview Customer",
    address: "1 Preview Street, Brooklyn NY",
    whenLabel: "",
  },
};

const crm = createLeProCrm(async ({ sourceId }) => FIXTURES[sourceId] || null);
const service = createWorkOrderService({
  store: createMemoryStore(),
  media,
  transcribe: createPassthroughTranscriber(),
  crm,
});

function json(res, code, body) {
  const raw = JSON.stringify(body);
  res.writeHead(code, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  });
  res.end(raw);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const page = `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Work order</title>
<style>
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0; background: #f8fafc; color: #0f172a; }
  main { max-width: 34rem; margin: 0 auto; padding: 1rem; }
  h1 { font-size: 1.25rem; margin: 0 0 .25rem; }
  button, select, input, textarea { font: inherit; }
  button { background: #0f172a; color: #fff; border: 0; border-radius: .6rem; padding: .7rem 1rem; }
  button.ghost { background: #e2e8f0; color: #0f172a; }
  .card { background: #fff; border-radius: .8rem; padding: 1rem; margin: .75rem 0; box-shadow: 0 1px 2px #0001; }
  label { display: block; font-weight: 650; margin: .6rem 0 .2rem; }
  input, select, textarea { width: 100%; box-sizing: border-box; padding: .55rem; border: 1px solid #cbd5e1; border-radius: .5rem; }
  .row { display: flex; gap: .5rem; flex-wrap: wrap; }
  .err { color: #b91c1c; font-weight: 650; }
  img, video, audio { max-width: 100%; margin-top: .4rem; }
  canvas { width: 100%; border: 1px solid #cbd5e1; border-radius: .5rem; background: #fff; }
</style>
<main>
  <h1 id="title">Work order</h1>
  <p id="sub"></p>
  <div id="app"></div>
</main>
<script>
const parts = location.pathname.split("/").filter(Boolean);
const tenantId = decodeURIComponent(parts[1] || "");
const id = decodeURIComponent(parts[2] || "");
const app = document.getElementById("app");

function card(html) {
  app.innerHTML = '<div class="card">' + html + "</div>";
}

async function api(path, opts) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

function mediaUrl(mediaId) {
  return "/wo-media/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(id) + "/" + encodeURIComponent(mediaId);
}

let order = null;

function render() {
  document.getElementById("title").textContent = order.kind === "estimate" ? "Estimate report" : "Service report";
  document.getElementById("sub").textContent = order.crm.customerName + " · " + order.crm.address;
  if (!order.claimedBy) {
    const options = order.roster.map((n) => '<option>' + n + "</option>").join("");
    card('<label>Your name</label><select id="who"><option value="">Pick your name</option>' + options + '</select><p><button id="claim" type="button">Open this job</button></p><p class="err" id="err"></p>');
    document.getElementById("claim").onclick = claim;
    return;
  }
  if (order.status === "submitted") {
    const lines = order.media.map((m) => {
      const play = m.role === "video"
        ? '<video controls src="' + mediaUrl(m.id) + '"></video>'
        : m.role === "voice"
        ? '<audio controls src="' + mediaUrl(m.id) + '"></audio>'
        : '<img alt="" src="' + mediaUrl(m.id) + '">';
      const note = m.transcript ? "<p>Transcript: " + m.transcript + "</p>" : "";
      const tag = m.markup ? "Marked-up copy" : (m.role === "photo" ? "Original photo" : m.role);
      return "<p><b>" + tag + "</b></p>" + play + note;
    }).join("");
    card("<p>Sent to the office.</p><p>" + order.claimedBy + "</p><p>" + order.workDone + "</p>" + lines);
    return;
  }
  const mates = order.roster.filter((n) => n !== order.claimedBy).map((n) => {
    const on = order.coworkers.includes(n) ? " checked" : "";
    return '<label><input type="checkbox" class="mate" value="' + n + '"' + on + "> " + n + "</label>";
  }).join("");
  const shots = order.media.filter((m) => m.role === "photo" && !m.markup).map((m) =>
    '<div><img alt="" src="' + mediaUrl(m.id) + '"><button type="button" class="ghost mark" data-id="' + m.id + '">Mark up</button></div>'
  ).join("");
  card(
    "<p>You are " + order.claimedBy + ".</p>" +
    (order.kind === "service"
      ? '<label>Clock in</label><input id="in" type="time" value="' + (order.clockIn || "") + '"><label>Clock out</label><input id="out" type="time" value="' + (order.clockOut || "") + '">'
      : "") +
    "<label>Co-workers</label>" + mates +
    '<label>' + (order.kind === "estimate" ? "What needs to be done" : "What was done") + '</label><textarea id="done">' + (order.workDone || "") + "</textarea>" +
    '<label>Photos or videos</label><input id="shots" type="file" accept="image/*,video/*" multiple>' +
    "<div>" + shots + "</div>" +
    '<label>Voice note</label><input id="voice" type="file" accept="audio/*">' +
    '<p class="err" id="err"></p><p id="need"></p>' +
    '<p><button id="save" type="button" class="ghost">Save</button> <button id="send" type="button">Send to office</button></p>' +
    '<canvas id="pad" width="640" height="480" hidden></canvas>'
  );
  const visual = order.media.filter((m) => (m.role === "photo" || m.role === "video") && !m.markup).length;
  if (order.kind === "service") {
    document.getElementById("need").textContent = visual < 3
      ? "Add at least 3 photos or videos before and after. " + visual + " so far."
      : "Photo count is enough.";
  }
  document.getElementById("save").onclick = saveFields;
  document.getElementById("send").onclick = send;
  document.getElementById("shots").onchange = (e) => uploadFiles(e.target.files, "photo");
  document.getElementById("voice").onchange = (e) => uploadFiles(e.target.files, "voice");
  for (const btn of document.querySelectorAll(".mark")) {
    btn.onclick = () => markup(btn.dataset.id);
  }
}

async function load() {
  order = await api("/wo-api/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(id));
  render();
}

async function claim() {
  try {
    order = await api("/wo-api/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(id) + "/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: document.getElementById("who").value }),
    });
    render();
  } catch (err) {
    document.getElementById("err").textContent = err.message;
  }
}

function selectedMates() {
  return [...document.querySelectorAll(".mate:checked")].map((el) => el.value);
}

async function saveFields() {
  order = await api("/wo-api/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(id) + "/fields", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      clockIn: document.getElementById("in") ? document.getElementById("in").value : "",
      clockOut: document.getElementById("out") ? document.getElementById("out").value : "",
      coworkers: selectedMates(),
      workDone: document.getElementById("done").value,
    }),
  });
  render();
}

async function uploadFiles(list, fallbackRole) {
  for (const file of list) {
    const role = file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "voice" : fallbackRole;
    const buf = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (const byte of buf) binary += String.fromCharCode(byte);
    const data = await api("/wo-api/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(id) + "/media", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        role,
        mime: file.type || "application/octet-stream",
        filename: file.name,
        base64: btoa(binary),
        transcript: role === "voice" || role === "video" ? "" : "",
      }),
    });
    order = data.order;
  }
  render();
}

async function markup(originalId) {
  const img = new Image();
  img.src = mediaUrl(originalId);
  await img.decode();
  const canvas = document.getElementById("pad");
  canvas.hidden = false;
  canvas.width = img.naturalWidth || 640;
  canvas.height = img.naturalHeight || 480;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#dc2626";
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  const buf = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const byte of buf) binary += String.fromCharCode(byte);
  const data = await api("/wo-api/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(id) + "/markup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ originalId, mime: "image/png", filename: "markup.png", base64: btoa(binary) }),
  });
  order = data.order;
  render();
}

async function send() {
  try {
    await saveFields();
    order = await api("/wo-api/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(id) + "/submit", { method: "POST" });
    render();
  } catch (err) {
    const el = document.getElementById("err");
    if (el) el.textContent = err.message;
  }
}

load().catch((err) => card('<p class="err">' + err.message + "</p>"));
</script>
`;

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "*" });
      res.end();
      return;
    }
    if (req.method === "POST" && url.pathname === "/wo-api/create") {
      const body = JSON.parse((await readBody(req)).toString() || "{}");
      const order = await service.create({
        tenantId: body.tenantId || LE_BRAND.tenantId,
        kind: body.kind,
        sourceType: body.sourceType,
        sourceId: body.sourceId,
        roster: body.roster || LE_BRAND.roster,
      });
      json(res, 201, order);
      return;
    }
    const mediaMatch = url.pathname.match(/^\/wo-media\/([^/]+)\/([^/]+)\/([^/]+)$/);
    if (req.method === "GET" && mediaMatch) {
      const order = service.get(decodeURIComponent(mediaMatch[1]), decodeURIComponent(mediaMatch[2]));
      const mediaId = decodeURIComponent(mediaMatch[3]);
      if (!order || !order.media.some((m) => m.id === mediaId)) {
        json(res, 404, { error: "Not found" });
        return;
      }
      const file = await media.get(mediaId);
      res.writeHead(200, {
        "content-type": file.mime || "application/octet-stream",
        "cache-control": "private, max-age=31536000",
      });
      res.end(file.body);
      return;
    }
    const apiMatch = url.pathname.match(/^\/wo-api\/([^/]+)\/([^/]+)(?:\/(claim|fields|media|markup|submit|report))?$/);
    if (apiMatch) {
      const tenantId = decodeURIComponent(apiMatch[1]);
      const id = decodeURIComponent(apiMatch[2]);
      const action = apiMatch[3] || "";
      if (req.method === "GET" && !action) {
        const order = service.get(tenantId, id);
        if (!order) json(res, 404, { error: "Work order not found" });
        else json(res, 200, order);
        return;
      }
      if (req.method === "GET" && action === "report") {
        const report = service.officeReport(tenantId, id);
        if (!report) json(res, 404, { error: "No office report yet" });
        else json(res, 200, report);
        return;
      }
      const raw = await readBody(req);
      const body = raw.length ? JSON.parse(raw.toString()) : {};
      if (action === "claim") {
        json(res, 200, await service.claim({ tenantId, id, name: body.name }));
        return;
      }
      if (action === "fields") {
        json(res, 200, await service.saveFields({ tenantId, id, ...body }));
        return;
      }
      if (action === "media") {
        const saved = await service.addMedia({
          tenantId,
          id,
          role: body.role,
          bytes: Buffer.from(body.base64 || "", "base64"),
          mime: body.mime,
          filename: body.filename,
          transcript: body.transcript,
          bucket: body.bucket || "durable",
        });
        json(res, 201, saved);
        return;
      }
      if (action === "markup") {
        const saved = await service.addMarkup({
          tenantId,
          id,
          originalId: body.originalId,
          bytes: Buffer.from(body.base64 || "", "base64"),
          mime: body.mime,
          filename: body.filename,
        });
        json(res, 201, saved);
        return;
      }
      if (action === "submit") {
        json(res, 200, await service.submit({ tenantId, id }));
        return;
      }
    }
    const pageMatch = url.pathname.match(/^\/wo\/([^/]+)\/([^/]+)$/);
    if (req.method === "GET" && pageMatch) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(page);
      return;
    }
    if (req.method === "GET" && url.pathname === "/health") {
      json(res, 200, { ok: true, buckets: ["durable", "preview"], livePro: false });
      return;
    }
    json(res, 404, { error: "Not found" });
  } catch (err) {
    json(res, 400, { error: err.message, blockers: err.blockers || [] });
  }
});

const port = Number(process.env.PORT || 8791);
server.listen(port, "127.0.0.1", () => {
  console.log(`workorder preview http://127.0.0.1:${port}/health`);
});
