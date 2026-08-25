const state = {
  user: null,
  token: localStorage.getItem("dmv_session") || "",
  tab: "board",
  board: null,
  sheet: null,
  busy: false,
  error: "",
  notice: "",
};

async function api(path, { method = "GET", body } = {}) {
  const headers = { Accept: "application/json" };
  if (state.token) headers["x-dmv-session"] = state.token;
  if (body != null) headers["content-type"] = "application/json";
  const res = await fetch(path, {
    method,
    headers,
    body: body != null ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function el(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstChild;
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function boot() {
  try {
    const me = await api("/api/auth?action=me");
    state.user = me.user;
  } catch {
    state.user = null;
  }
  render();
  if (state.user) await refreshBoard();
}

async function refreshBoard() {
  state.busy = true;
  state.error = "";
  render();
  try {
    state.board = await api("/api/board");
  } catch (e) {
    state.error = e.message;
  } finally {
    state.busy = false;
    render();
  }
}

function render() {
  const root = document.getElementById("app");
  if (!state.user) {
    root.replaceChildren(renderLogin());
    return;
  }
  const shell = el(`<div class="app-shell"></div>`);
  shell.append(
    renderTop(),
    state.error ? el(`<div class="err">${esc(state.error)}</div>`) : "",
    state.notice ? el(`<div class="ok">${esc(state.notice)}</div>`) : "",
    renderTab(),
    renderTabs(),
    state.sheet ? renderSheet() : ""
  );
  // filter empty text nodes from optional bits
  [...shell.childNodes].forEach((n) => {
    if (n.nodeType === 3 && !n.textContent.trim()) n.remove();
    if (n === "") n.remove?.();
  });
  root.replaceChildren(shell);
}

function renderLogin() {
  const box = el(`
    <div class="login">
      <h1>DMV Board</h1>
      <p>Soft launch — email sign-in, no password yet. Admin test account is ready.</p>
      <div class="field">
        <label>Email</label>
        <input id="email" type="email" value="admin@admin.com" autocomplete="username" />
      </div>
      <div class="field">
        <label>Your name</label>
        <input id="name" type="text" value="Admin" autocomplete="name" />
      </div>
      <button class="btn block" id="loginBtn">Sign in</button>
      <p class="muted" style="margin-top:14px">Tip: later you can sign in with your real email and compare against this admin profile.</p>
      <div id="loginErr"></div>
    </div>
  `);
  box.querySelector("#loginBtn").onclick = async () => {
    const email = box.querySelector("#email").value.trim();
    const displayName = box.querySelector("#name").value.trim();
    const err = box.querySelector("#loginErr");
    err.innerHTML = "";
    try {
      const data = await api("/api/auth?action=login", { method: "POST", body: { email, displayName } });
      state.token = data.token;
      localStorage.setItem("dmv_session", data.token);
      state.user = data.user;
      render();
      await refreshBoard();
    } catch (e) {
      err.append(el(`<div class="err">${esc(e.message)}</div>`));
    }
  };
  return box;
}

function renderTop() {
  return el(`
    <div class="top">
      <div class="brand">DMV <span>Board · soft launch</span></div>
      <div class="userpill">${esc(state.user.displayName || state.user.email)} · ${esc(state.user.role)}</div>
    </div>
  `);
}

function renderTabs() {
  const tabs = [
    ["board", "📋", "Board"],
    ["cars", "🚗", "Cars"],
    ["people", "👤", "People"],
    ["add", "＋", "Add"],
  ];
  const bar = el(`<div class="tabs"></div>`);
  for (const [id, ico, label] of tabs) {
    const b = el(`<button class="tab ${state.tab === id ? "on" : ""}" type="button"><span class="ico">${ico}</span>${label}</button>`);
    b.onclick = () => {
      state.tab = id;
      state.notice = "";
      render();
    };
    bar.append(b);
  }
  return bar;
}

function renderTab() {
  if (state.tab === "board") return renderBoard();
  if (state.tab === "cars") return renderCars();
  if (state.tab === "people") return renderPeople();
  return renderAdd();
}

function renderBoard() {
  const b = state.board?.board || { flags: [], counts: {} };
  const c = b.counts || {};
  const wrap = el(`<div class="grid"></div>`);
  const stats = el(`
    <div class="card">
      <h2>Needs attention</h2>
      <div class="statrow">
        <div class="stat"><div class="n">${c.flags ?? "—"}</div><div class="l">Flags</div></div>
        <div class="stat"><div class="n">${c.openTickets ?? "—"}</div><div class="l">Open tickets</div></div>
        <div class="stat"><div class="n">${c.vehicles ?? "—"}</div><div class="l">Cars</div></div>
        <div class="stat"><div class="n">${c.people ?? "—"}</div><div class="l">People</div></div>
      </div>
    </div>
  `);
  const flags = el(`<div class="card"><h2>Board</h2></div>`);
  const list = b.flags || [];
  if (!list.length) {
    flags.append(el(`<div class="muted">Nothing flagged yet — add a license or car, then pull NYC tickets.</div>`));
  } else {
    for (const f of list) {
      flags.append(
        el(`
        <div class="flag">
          <div class="dot ${esc(f.severity)}"></div>
          <div>
            <div><strong>${esc(f.label)}</strong> · <span class="chip">${esc(f.severity.replace("_", " "))}</span></div>
            <div class="muted">${esc(f.detail)}</div>
          </div>
        </div>
      `)
      );
    }
  }
  const sources = state.board?.sources;
  const src = el(`
    <div class="card">
      <h2>Where data comes from</h2>
      <div class="sources">
        <div>✅ NYC parking / camera open tickets — City Open Data (by plate)</div>
        <div>✅ VIN decode (year / make / model) — NHTSA public API</div>
        <div>✅ License & registration — photo upload reads text in-app → confirm → save</div>
        <div>⚠️ Not auto-scraped (needs official paid/legal access later): NY DMV driver & registration abstracts, NJ portal scrapes, statewide moving tickets</div>
      </div>
    </div>
  `);
  wrap.append(stats, flags, src);
  return wrap;
}

function renderCars() {
  const cars = state.board?.vehicles || [];
  const card = el(`<div class="card"><h2>Cars</h2></div>`);
  if (!cars.length) {
    card.append(el(`<div class="muted">No cars yet.</div>`));
    return card;
  }
  for (const v of cars) {
    const title = [v.year, v.make, v.model].filter(Boolean).join(" ") || "Vehicle";
    const item = el(`
      <div class="list-item">
        <div>
          <h3>${esc(title)}</h3>
          <div class="muted">${esc(v.plateState || "")} ${esc(v.plate || "no plate")} · holding: ${esc(v.holding || "—")}</div>
          <div class="muted">Reg exp: ${esc(v.registrationExpiry || "—")}</div>
        </div>
        <button class="btn secondary" type="button">Tickets</button>
      </div>
    `);
    item.querySelector("button").onclick = () => openTicketPull(v);
    card.append(item);
  }
  return card;
}

function renderPeople() {
  const people = state.board?.people || [];
  const card = el(`<div class="card"><h2>People</h2></div>`);
  if (!people.length) {
    card.append(el(`<div class="muted">No people yet — add from a license photo or text.</div>`));
    return card;
  }
  for (const p of people) {
    card.append(
      el(`
      <div class="list-item">
        <div>
          <h3>${esc(p.fullName)}</h3>
          <div class="muted">${esc(p.licenseState || "—")} ${esc(p.licenseMasked || "")} · exp ${esc(p.licenseExpiry || "—")}</div>
        </div>
      </div>
    `)
    );
  }
  return card;
}

function renderAdd() {
  const wrap = el(`<div class="grid two"></div>`);
  const person = el(`
    <div class="card">
      <h2>New person from license</h2>
      <p class="muted">Upload front/back photos (we read the text), or paste OCR / barcode text. You confirm before it saves.</p>
      <div class="actions">
        <button class="btn" type="button" id="addLic">Add license</button>
      </div>
    </div>
  `);
  person.querySelector("#addLic").onclick = () => openLicenseSheet();
  const car = el(`
    <div class="card">
      <h2>New car</h2>
      <p class="muted">Plate, VIN, or registration photo/text. VIN fills year/make/model from NHTSA. Plate can pull NYC open tickets.</p>
      <div class="actions">
        <button class="btn" type="button" id="addCar">Add car</button>
      </div>
    </div>
  `);
  car.querySelector("#addCar").onclick = () => openCarSheet();
  wrap.append(person, car);
  return wrap;
}

function openLicenseSheet() {
  state.sheet = { type: "license", fields: null, text: "", frontDataUrl: "", backDataUrl: "" };
  render();
}

function openCarSheet() {
  state.sheet = { type: "car", plate: "", state: "NY", vin: "", text: "", fields: null, regPhotoDataUrl: "" };
  render();
}

function openTicketPull(vehicle) {
  state.sheet = {
    type: "tickets",
    vehicleId: vehicle.id,
    plate: vehicle.plate || "",
    state: vehicle.plateState || "NY",
    result: null,
  };
  render();
}

function renderSheet() {
  const s = state.sheet;
  const overlay = el(`<div class="sheet"><div class="panel"></div></div>`);
  const panel = overlay.querySelector(".panel");
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) {
      state.sheet = null;
      render();
    }
  });

  if (s.type === "license") {
    panel.append(el(`<h2 style="margin-top:0">License → person</h2>`));
    panel.append(
      el(`
      <div class="field">
        <label>Text from photos (auto-filled) or paste</label>
        <textarea id="licText" rows="6" placeholder="Upload front/back — text appears here — or paste barcode/OCR text">${esc(s.text)}</textarea>
      </div>
    `)
    );
    panel.append(
      el(`
      <div class="grid two">
        <div class="field">
          <label>Front photo</label>
          <input type="file" id="front" accept="image/*" capture="environment" />
        </div>
        <div class="field">
          <label>Back photo</label>
          <input type="file" id="back" accept="image/*" capture="environment" />
        </div>
      </div>
    `)
    );
    const preview = el(`<div id="prev"></div>`);
    panel.append(preview);
    const actions = el(`<div class="actions"></div>`);
    const parseBtn = el(`<button class="btn" type="button">Read fields</button>`);
    const saveBtn = el(`<button class="btn secondary" type="button" ${s.fields ? "" : "disabled"}>Confirm & save</button>`);
    const cancel = el(`<button class="btn ghost" type="button">Cancel</button>`);
    cancel.onclick = () => {
      state.sheet = null;
      render();
    };
    parseBtn.onclick = async () => {
      try {
        const text = (panel.querySelector("#licText")?.value || s.text || "").trim();
        if (!text) throw new Error("Add a photo or paste license text first");
        s.text = text;
        state.error = "";
        state.notice = "Reading license fields…";
        const data = await api("/api/lookup?action=parse_license", { method: "POST", body: { text } });
        s.fields = data.fields;
        s.importJobId = data.importJobId;
        state.notice = "Review the fields, then confirm.";
        render();
      } catch (e) {
        state.error = e.message;
        render();
      }
    };
    saveBtn.onclick = async () => {
      if (!s.fields) return;
      try {
        await api("/api/records?action=create_person_from_license", {
          method: "POST",
          body: { fields: s.fields, importJobId: s.importJobId },
        });
        state.sheet = null;
        state.notice = "Person saved from license.";
        state.tab = "people";
        await refreshBoard();
      } catch (e) {
        state.error = e.message;
        render();
      }
    };
    actions.append(parseBtn, saveBtn, cancel);
    panel.append(actions);
    if (s.fields) {
      panel.append(el(`<div class="ok">Review these fields, then confirm.</div>`));
      panel.append(renderFieldEditor(s.fields, (next) => (s.fields = next)));
    }

    const front = panel.querySelector("#front");
    const back = panel.querySelector("#back");
    const onFile = (key) => async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      const side = key === "frontDataUrl" ? "front" : "back";
      try {
        const url = await readDataUrl(file);
        s[key] = url;
        preview.replaceChildren(
          el(`<div class="muted" id="ocrStatus">Reading ${side} photo…</div>`),
          el(`<img class="preview" src="${url}" alt="preview" />`)
        );
        const statusEl = preview.querySelector("#ocrStatus");
        const text = await ocrImageDataUrl(url, (msg) => {
          if (statusEl) statusEl.textContent = msg;
        });
        const ta = panel.querySelector("#licText");
        const merged = [ta.value.trim(), text].filter(Boolean).join("\n\n");
        ta.value = merged;
        s.text = merged;
        if (statusEl) statusEl.textContent = `${side} photo read — review text, then tap Read fields.`;
        if (merged && !s.fields) {
          parseBtn.click();
        }
      } catch (e) {
        state.error = e.message || "Photo read failed";
        render();
      }
    };
    front?.addEventListener("change", onFile("frontDataUrl"));
    back?.addEventListener("change", onFile("backDataUrl"));
  }

  if (s.type === "car") {
    panel.append(el(`<h2 style="margin-top:0">Add car</h2>`));
    panel.append(
      el(`
      <div class="grid two">
        <div class="field"><label>Plate</label><input id="plate" value="${esc(s.plate)}" /></div>
        <div class="field"><label>State</label><input id="st" value="${esc(s.state)}" maxlength="2" /></div>
      </div>
      <div class="field"><label>VIN</label><input id="vin" value="${esc(s.vin)}" placeholder="17 characters" /></div>
      <div class="field"><label>Registration photo</label><input type="file" id="regPhoto" accept="image/*" capture="environment" /></div>
      <div class="field"><label>Or paste registration text</label><textarea id="regText" rows="4">${esc(s.text)}</textarea></div>
      <div id="regPrev"></div>
    `)
    );
    const regPrev = panel.querySelector("#regPrev");
    const actions = el(`<div class="actions"></div>`);
    const decode = el(`<button class="btn secondary" type="button">Decode VIN</button>`);
    const parse = el(`<button class="btn secondary" type="button">Read registration</button>`);
    const save = el(`<button class="btn" type="button">Save car</button>`);
    const cancel = el(`<button class="btn ghost" type="button">Cancel</button>`);
    cancel.onclick = () => {
      state.sheet = null;
      render();
    };
    decode.onclick = async () => {
      try {
        const vin = panel.querySelector("#vin").value.trim();
        const data = await api(`/api/lookup?action=vin&vin=${encodeURIComponent(vin)}`);
        s.fields = {
          ...(s.fields || {}),
          vin: data.vin,
          year: data.year,
          make: data.make,
          model: data.model,
          bodyClass: data.bodyClass,
          plate: panel.querySelector("#plate").value.trim(),
          state: panel.querySelector("#st").value.trim() || "NY",
        };
        render();
      } catch (e) {
        state.error = e.message;
        render();
      }
    };
    parse.onclick = async () => {
      try {
        const text = (panel.querySelector("#regText")?.value || s.text || "").trim();
        if (!text && !panel.querySelector("#vin").value.trim() && !panel.querySelector("#plate").value.trim()) {
          throw new Error("Add a plate, VIN, or registration photo/text first");
        }
        if (text) {
          const data = await api("/api/lookup?action=parse_registration", { method: "POST", body: { text } });
          s.fields = {
            ...data.fields,
            plate: data.fields.plate || panel.querySelector("#plate").value.trim(),
            state: data.fields.state || panel.querySelector("#st").value.trim() || "NY",
          };
          s.importJobId = data.importJobId;
          if (s.fields.vin) panel.querySelector("#vin").value = s.fields.vin;
          if (s.fields.plate) panel.querySelector("#plate").value = s.fields.plate;
        }
        render();
      } catch (e) {
        state.error = e.message;
        render();
      }
    };
    panel.querySelector("#regPhoto")?.addEventListener("change", async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      try {
        const url = await readDataUrl(file);
        s.regPhotoDataUrl = url;
        regPrev.replaceChildren(
          el(`<div class="muted" id="regOcrStatus">Reading registration photo…</div>`),
          el(`<img class="preview" src="${url}" alt="registration preview" />`)
        );
        const statusEl = regPrev.querySelector("#regOcrStatus");
        const text = await ocrImageDataUrl(url, (msg) => {
          if (statusEl) statusEl.textContent = msg;
        });
        const ta = panel.querySelector("#regText");
        const merged = [ta.value.trim(), text].filter(Boolean).join("\n\n");
        ta.value = merged;
        s.text = merged;
        if (statusEl) statusEl.textContent = "Registration photo read — review, then Read registration.";
        if (merged) parse.click();
      } catch (e) {
        state.error = e.message || "Photo read failed";
        render();
      }
    });
    save.onclick = async () => {
      try {
        const fields = {
          ...(s.fields || {}),
          plate: panel.querySelector("#plate").value.trim() || s.fields?.plate,
          state: panel.querySelector("#st").value.trim() || "NY",
          vin: panel.querySelector("#vin").value.trim() || s.fields?.vin,
        };
        const data = await api("/api/records?action=create_vehicle", {
          method: "POST",
          body: { fields, importJobId: s.importJobId },
        });
        state.sheet = null;
        state.notice = "Car saved.";
        state.tab = "cars";
        await refreshBoard();
        // optional: auto-offer ticket pull
        const vehicle = (state.board?.vehicles || []).find((v) => v.id === data.vehicleId);
        if (vehicle?.plate) openTicketPull(vehicle);
      } catch (e) {
        state.error = e.message;
        render();
      }
    };
    actions.append(decode, parse, save, cancel);
    panel.append(actions);
    if (s.fields) {
      panel.append(el(`<div class="ok">Ready to save — edit if needed.</div>`));
      panel.append(renderFieldEditor(s.fields, (next) => (s.fields = next)));
    }
  }

  if (s.type === "tickets") {
    panel.append(el(`<h2 style="margin-top:0">NYC open tickets</h2>`));
    panel.append(
      el(`
      <div class="grid two">
        <div class="field"><label>Plate</label><input id="plate" value="${esc(s.plate)}" /></div>
        <div class="field"><label>State</label><input id="st" value="${esc(s.state)}" maxlength="2" /></div>
      </div>
      <p class="muted">Uses NYC Open Data (public). Not NY statewide DMV abstracts.</p>
    `)
    );
    const actions = el(`<div class="actions"></div>`);
    const pull = el(`<button class="btn" type="button">Pull tickets</button>`);
    const save = el(`<button class="btn secondary" type="button" ${s.result ? "" : "disabled"}>Import into Board</button>`);
    const cancel = el(`<button class="btn ghost" type="button">Close</button>`);
    cancel.onclick = () => {
      state.sheet = null;
      render();
    };
    pull.onclick = async () => {
      try {
        const plate = panel.querySelector("#plate").value.trim();
        const st = panel.querySelector("#st").value.trim() || "NY";
        const data = await api(`/api/lookup?action=nyc_tickets&plate=${encodeURIComponent(plate)}&state=${encodeURIComponent(st)}`);
        s.result = data;
        s.plate = plate;
        s.state = st;
        render();
      } catch (e) {
        state.error = e.message;
        render();
      }
    };
    save.onclick = async () => {
      try {
        const data = await api("/api/lookup?action=import_nyc_tickets", {
          method: "POST",
          body: { plate: s.plate, state: s.state, vehicleId: s.vehicleId },
        });
        state.sheet = null;
        state.notice = `Imported ${data.imported} ticket(s). Open balance $${Number(data.openBalance || 0).toFixed(2)}.`;
        state.tab = "board";
        await refreshBoard();
      } catch (e) {
        state.error = e.message;
        render();
      }
    };
    actions.append(pull, save, cancel);
    panel.append(actions);
    if (s.result) {
      panel.append(
        el(`
        <div class="ok">${s.result.openCount} open · $${Number(s.result.openBalance || 0).toFixed(2)} due · ${s.result.count} total rows</div>
      `)
      );
      for (const t of (s.result.tickets || []).slice(0, 12)) {
        panel.append(
          el(`
          <div class="list-item">
            <div>
              <h3>${esc(t.violation || "Violation")}</h3>
              <div class="muted">${esc(t.issueDate || "")} · summons ${esc(t.summonsNumber)} · due $${Number(t.amountDue || 0).toFixed(2)}</div>
            </div>
          </div>
        `)
        );
      }
    }
  }

  return overlay;
}

function renderFieldEditor(fields, onChange) {
  const wrap = el(`<div class="grid two" style="margin-top:10px"></div>`);
  const keys = Object.keys(fields).filter((k) => typeof fields[k] !== "object" || fields[k] == null);
  for (const k of keys) {
    const field = el(`
      <div class="field">
        <label>${esc(k)}</label>
        <input data-k="${esc(k)}" value="${esc(fields[k] ?? "")}" />
      </div>
    `);
    field.querySelector("input").addEventListener("input", (e) => {
      fields[k] = e.target.value;
      onChange(fields);
    });
    wrap.append(field);
  }
  return wrap;
}

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

let tesseractLoader = null;
async function loadTesseract() {
  if (window.Tesseract?.recognize) return window.Tesseract;
  if (tesseractLoader) return tesseractLoader;
  tesseractLoader = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
    s.async = true;
    s.onload = () => resolve(window.Tesseract);
    s.onerror = () => reject(new Error("Could not load photo reader"));
    document.head.appendChild(s);
  });
  return tesseractLoader;
}

async function ocrImageDataUrl(dataUrl, onStatus) {
  const Tesseract = await loadTesseract();
  onStatus?.("Reading photo…");
  const result = await Tesseract.recognize(dataUrl, "eng", {
    logger: (m) => {
      if (m.status === "recognizing text" && m.progress != null) {
        onStatus?.(`Reading photo… ${Math.round(m.progress * 100)}%`);
      }
    },
  });
  return String(result?.data?.text || "").trim();
}

boot();
