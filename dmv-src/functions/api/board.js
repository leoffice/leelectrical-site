import { bad, json, requireUser } from "../_lib/db.js";

function daysUntil(dateStr) {
  if (!dateStr) return null;
  const t = Date.parse(dateStr.includes("T") ? dateStr : dateStr + "T12:00:00");
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - Date.now()) / (1000 * 60 * 60 * 24));
}

function flagFromExpiry(label, dateStr, subject) {
  const d = daysUntil(dateStr);
  if (d == null) return null;
  if (d < 0) return { severity: "expired", label, detail: `${subject} expired ${Math.abs(d)}d ago`, date: dateStr };
  if (d <= 30) return { severity: "due_soon", label, detail: `${subject} due in ${d}d`, date: dateStr };
  return null;
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== "GET") return bad("GET only", 405);
  const user = await requireUser(env, request);
  if (!user) return bad("Sign in first", 401);

  const [people, licenses, vehicles, plates, regs, policies, violations, assignments] = await Promise.all([
    env.DB.prepare(`SELECT * FROM people ORDER BY full_name`).all(),
    env.DB.prepare(`SELECT * FROM licenses`).all(),
    env.DB.prepare(`SELECT * FROM vehicles ORDER BY year DESC, make, model`).all(),
    env.DB.prepare(`SELECT * FROM plates WHERE active = 1`).all(),
    env.DB.prepare(`SELECT * FROM registrations`).all(),
    env.DB.prepare(`SELECT * FROM insurance_policies`).all(),
    env.DB.prepare(`SELECT * FROM violations WHERE COALESCE(amount_due, 0) > 0 OR status = 'open' ORDER BY issued_at DESC`).all(),
    env.DB.prepare(
      `SELECT a.*, p.full_name AS person_name FROM vehicle_assignments a
       LEFT JOIN people p ON p.id = a.person_id
       WHERE a.to_date IS NULL OR a.to_date = ''`
    ).all(),
  ]);

  const flags = [];
  for (const lic of licenses.results || []) {
    const person = (people.results || []).find((p) => p.id === lic.person_id);
    const name = person?.full_name || "Driver";
    const f = flagFromExpiry("License", lic.expiry_date, `${name} license`);
    if (f) flags.push({ ...f, personId: lic.person_id, licenseId: lic.id });
  }
  for (const reg of regs.results || []) {
    const veh = (vehicles.results || []).find((v) => v.id === reg.vehicle_id);
    const label = veh ? `${veh.year || ""} ${veh.make || ""} ${veh.model || ""}`.trim() : "Vehicle";
    const f = flagFromExpiry("Registration", reg.expiry_date, `${label} registration`);
    if (f) flags.push({ ...f, vehicleId: reg.vehicle_id, registrationId: reg.id });
  }
  for (const pol of policies.results || []) {
    const f = flagFromExpiry("Insurance", pol.expiry_date, `${pol.carrier || "Policy"} insurance`);
    if (f) flags.push({ ...f, policyId: pol.id });
  }
  for (const v of violations.results || []) {
    flags.push({
      severity: (v.penalty_amount || 0) > 0 ? "penalty" : "open_ticket",
      label: v.kind === "moving" ? "Moving ticket" : "Parking / camera",
      detail: `${v.plate || "—"} · $${Number(v.amount_due || 0).toFixed(2)} due · ${v.description || v.source_ref || ""}`.trim(),
      violationId: v.id,
      vehicleId: v.vehicle_id,
      personId: v.person_id,
      date: v.issued_at,
    });
  }

  const severityRank = { expired: 0, penalty: 1, open_ticket: 2, due_soon: 3 };
  flags.sort((a, b) => (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9));

  const plateByVehicle = {};
  for (const pl of plates.results || []) {
    if (!plateByVehicle[pl.vehicle_id]) plateByVehicle[pl.vehicle_id] = pl;
  }
  const holdByVehicle = {};
  for (const a of assignments.results || []) {
    holdByVehicle[a.vehicle_id] = a;
  }

  return json({
    ok: true,
    board: {
      flags,
      counts: {
        people: (people.results || []).length,
        vehicles: (vehicles.results || []).length,
        openTickets: (violations.results || []).length,
        flags: flags.length,
      },
    },
    people: (people.results || []).map((p) => {
      const lic = (licenses.results || []).find((l) => l.person_id === p.id);
      return {
        id: p.id,
        fullName: p.full_name,
        preferredName: p.preferred_name,
        licenseState: lic?.state || null,
        licenseExpiry: lic?.expiry_date || null,
        licenseMasked: lic?.number_masked || null,
      };
    }),
    vehicles: (vehicles.results || []).map((v) => {
      const pl = plateByVehicle[v.id];
      const hold = holdByVehicle[v.id];
      const reg = (regs.results || []).find((r) => r.vehicle_id === v.id);
      return {
        id: v.id,
        year: v.year,
        make: v.make,
        model: v.model,
        color: v.color,
        vin: v.vin,
        plate: pl?.plate || null,
        plateState: pl?.state || null,
        holding: hold?.location || hold?.person_name || null,
        holderPersonId: hold?.person_id || null,
        registrationExpiry: reg?.expiry_date || null,
      };
    }),
    sources: {
      nycTickets: "NYC Open Data nc67-uf89 (public)",
      vinDecode: "NHTSA vPIC (public)",
      licenseIntake: "Photo upload (in-app OCR) / barcode text → confirm",
      notAutomated: [
        "NYS DMV owner/driver abstracts (paid DPPA Record Search)",
        "NJ MVC portal scrapes",
        "Statewide moving-violation portals without an approved API",
      ],
    },
  });
}
