/** Public / permitted data sources — no government-portal scraping. */

export async function decodeVin(vin) {
  const clean = String(vin || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-HJ-NPR-Z0-9]/g, "");
  if (clean.length !== 17) {
    return { ok: false, error: "VIN must be 17 characters" };
  }
  const url = `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${encodeURIComponent(clean)}?format=json`;
  const res = await fetch(url);
  if (!res.ok) return { ok: false, error: `NHTSA HTTP ${res.status}` };
  const data = await res.json();
  const r = (data.Results && data.Results[0]) || {};
  return {
    ok: true,
    source: "nhtsa_vpic",
    vin: clean,
    year: r.ModelYear ? Number(r.ModelYear) : null,
    make: r.Make || null,
    model: r.Model || null,
    bodyClass: r.BodyClass || null,
    vehicleType: r.VehicleType || null,
    errorCode: r.ErrorCode || null,
    errorText: r.ErrorText || null,
  };
}

export async function nycOpenTicketsByPlate(plate, state = "NY") {
  const p = String(plate || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  const st = String(state || "NY")
    .trim()
    .toUpperCase()
    .slice(0, 2);
  if (!p) return { ok: false, error: "Plate required" };

  // NYC Open Data — Open Parking and Camera Violations (public SODA API)
  // https://data.cityofnewyork.us/City-Government/Open-Parking-and-Camera-Violations/nc67-uf89
  const where = encodeURIComponent(`plate='${p.replace(/'/g, "''")}' AND state='${st.replace(/'/g, "''")}'`);
  const url = `https://data.cityofnewyork.us/resource/nc67-uf89.json?$where=${where}&$limit=200&$order=issue_date DESC`;
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) return { ok: false, error: `NYC Open Data HTTP ${res.status}` };
  const rows = await res.json();
  const tickets = (rows || []).map((row) => ({
    summonsNumber: row.summons_number,
    plate: row.plate,
    state: row.state,
    issueDate: row.issue_date,
    violation: row.violation,
    fineAmount: num(row.fine_amount),
    penaltyAmount: num(row.penalty_amount),
    interestAmount: num(row.interest_amount),
    paymentAmount: num(row.payment_amount),
    amountDue: num(row.amount_due),
    precinct: row.precinct,
    county: row.county,
    issuingAgency: row.issuing_agency,
    violationStatus: row.violation_status,
    summonsImageUrl: row.summons_image && row.summons_image.url ? row.summons_image.url : null,
    raw: row,
  }));
  const open = tickets.filter((t) => (t.amountDue || 0) > 0);
  return {
    ok: true,
    source: "nyc_open_data_nc67-uf89",
    plate: p,
    state: st,
    count: tickets.length,
    openCount: open.length,
    openBalance: open.reduce((s, t) => s + (t.amountDue || 0), 0),
    tickets,
  };
}

function num(v) {
  if (v == null || v === "") return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Parse common AAMVA PDF417 / OCR text blobs from NY/NJ licenses into fields.
 * Soft-launch path: client or vision can send extracted text; we structure it.
 */
export function parseLicenseText(text) {
  const t = String(text || "");
  const out = {
    fullName: null,
    firstName: null,
    lastName: null,
    middleName: null,
    dob: null,
    licenseNumber: null,
    class: null,
    state: null,
    issueDate: null,
    expiryDate: null,
    sex: null,
    height: null,
    eyes: null,
    addressLine: null,
    city: null,
    zip: null,
    restrictions: null,
    endorsements: null,
  };

  // AAMVA element IDs (common on barcode decode / OCR dumps)
  const aamva = {
    DCS: "lastName",
    DAC: "firstName",
    DAD: "middleName",
    DBB: "dob",
    DAG: "addressLine",
    DAI: "city",
    DAJ: "state",
    DAK: "zip",
    DAQ: "licenseNumber",
    DCA: "class",
    DBD: "issueDate",
    DBA: "expiryDate",
    DBC: "sex",
    DAU: "height",
    DAY: "eyes",
    DCR: "restrictions",
    DCD: "endorsements",
  };
  for (const [code, field] of Object.entries(aamva)) {
    const m = t.match(new RegExp(`${code}([^\n\r]+)`, "i"));
    if (m) out[field] = clean(m[1]);
  }

  // Human-readable OCR fallbacks
  if (!out.licenseNumber) {
    const m = t.match(/(?:DL|LIC(?:ENSE)?(?:\s*NO\.?)?|ID)[:\s#]*([A-Z0-9]{6,15})/i);
    if (m) out.licenseNumber = clean(m[1]);
  }
  if (!out.expiryDate) {
    const m = t.match(/(?:EXP(?:IRES)?|EXPIRATION)[:\s]*([0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{2,4})/i);
    if (m) out.expiryDate = normalizeDate(m[1]);
  }
  if (!out.dob) {
    const m = t.match(/(?:DOB|BIRTH)[:\s]*([0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{2,4})/i);
    if (m) out.dob = normalizeDate(m[1]);
  }
  if (!out.issueDate) {
    const m = t.match(/(?:ISS(?:UED)?|ISSUE)[:\s]*([0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{2,4})/i);
    if (m) out.issueDate = normalizeDate(m[1]);
  }
  if (!out.state) {
    if (/\bNEW YORK\b|\bNY\b/.test(t)) out.state = "NY";
    else if (/\bNEW JERSEY\b|\bNJ\b/.test(t)) out.state = "NJ";
  }
  if (!out.fullName && (out.firstName || out.lastName)) {
    out.fullName = [out.firstName, out.middleName, out.lastName].filter(Boolean).join(" ");
  }
  if (!out.fullName) {
    const m = t.match(/([A-Z][A-Z'\-]+),\s*([A-Z][A-Z'\-]+(?:\s+[A-Z])?)/);
    if (m) {
      out.lastName = m[1];
      out.firstName = m[2];
      out.fullName = `${m[2]} ${m[1]}`;
    }
  }

  // Normalize AAMVA dates YYYYMMDD → YYYY-MM-DD
  for (const k of ["dob", "issueDate", "expiryDate"]) {
    if (out[k] && /^\d{8}$/.test(out[k])) {
      out[k] = `${out[k].slice(0, 4)}-${out[k].slice(4, 6)}-${out[k].slice(6, 8)}`;
    } else if (out[k]) {
      out[k] = normalizeDate(out[k]);
    }
  }
  if (out.zip) out.zip = String(out.zip).replace(/\D/g, "").slice(0, 5) || out.zip;

  return out;
}

export function parseRegistrationText(text) {
  const t = String(text || "");
  const out = {
    plate: null,
    state: null,
    vin: null,
    year: null,
    make: null,
    model: null,
    registrantName: null,
    issueDate: null,
    expiryDate: null,
    class: null,
  };
  const vin = t.match(/\b([A-HJ-NPR-Z0-9]{17})\b/i);
  if (vin) out.vin = vin[1].toUpperCase();
  const plate = t.match(/(?:PLATE|PLT)[:\s#]*([A-Z0-9]{2,8})/i);
  if (plate) out.plate = plate[1].toUpperCase();
  if (/\bNEW YORK\b|\bNY\b/.test(t)) out.state = "NY";
  else if (/\bNEW JERSEY\b|\bNJ\b/.test(t)) out.state = "NJ";
  const exp = t.match(/(?:EXP(?:IRES)?|EXPIRATION)[:\s]*([0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{2,4})/i);
  if (exp) out.expiryDate = normalizeDate(exp[1]);
  const iss = t.match(/(?:ISS(?:UED)?|ISSUE)[:\s]*([0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{2,4})/i);
  if (iss) out.issueDate = normalizeDate(iss[1]);
  const ym = t.match(/\b(19|20)\d{2}\b\s+([A-Z]{2,}(?:\s+[A-Z0-9]+)?)/);
  if (ym) {
    out.year = Number(ym[0].slice(0, 4));
  }
  return out;
}

function clean(s) {
  return String(s || "")
    .replace(/^\s+|\s+$/g, "")
    .replace(/\s+/g, " ");
}

function normalizeDate(s) {
  const t = clean(s);
  if (/^\d{8}$/.test(t)) return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`;
  const m = t.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (!m) return t;
  let y = Number(m[3]);
  if (y < 100) y += y > 50 ? 1900 : 2000;
  const mm = String(m[1]).padStart(2, "0");
  const dd = String(m[2]).padStart(2, "0");
  return `${y}-${mm}-${dd}`;
}
