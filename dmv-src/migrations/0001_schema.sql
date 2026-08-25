-- DMV Command Center — Board + People + Vehicles
-- Statuses (expired / due / unpaid) are computed at read time from dates/balances.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer', -- admin | editor | viewer
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  preferred_name TEXT,
  dob TEXT,
  phone TEXT,
  email TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  state TEXT NOT NULL, -- NY | NJ
  number_masked TEXT,
  number_full TEXT, -- stored; UI masks by default
  class TEXT,
  endorsements TEXT,
  restrictions TEXT,
  issue_date TEXT,
  expiry_date TEXT,
  sex TEXT,
  height TEXT,
  eyes TEXT,
  address_line TEXT,
  city TEXT,
  zip TEXT,
  raw_ocr_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vehicles (
  id TEXT PRIMARY KEY,
  year INTEGER,
  make TEXT,
  model TEXT,
  color TEXT,
  vin TEXT,
  body_class TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS plates (
  id TEXT PRIMARY KEY,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  plate TEXT NOT NULL,
  plate_type TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  from_date TEXT,
  to_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vehicle_assignments (
  id TEXT PRIMARY KEY,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
  location TEXT,
  role TEXT, -- holder | driver | owner
  from_date TEXT NOT NULL,
  to_date TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS registrations (
  id TEXT PRIMARY KEY,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  plate TEXT,
  vin TEXT,
  registrant_name TEXT,
  issue_date TEXT,
  expiry_date TEXT,
  class TEXT,
  raw_ocr_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inspections (
  id TEXT PRIMARY KEY,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  state TEXT,
  status TEXT, -- passed | failed | due
  inspected_at TEXT,
  expiry_date TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS insurance_policies (
  id TEXT PRIMARY KEY,
  carrier TEXT,
  policy_number TEXT,
  effective_date TEXT,
  expiry_date TEXT,
  raw_ocr_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS policy_vehicles (
  policy_id TEXT NOT NULL REFERENCES insurance_policies(id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  PRIMARY KEY (policy_id, vehicle_id)
);

CREATE TABLE IF NOT EXISTS policy_drivers (
  policy_id TEXT NOT NULL REFERENCES insurance_policies(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (policy_id, person_id)
);

CREATE TABLE IF NOT EXISTS ezpass_accounts (
  id TEXT PRIMARY KEY,
  agency TEXT,
  account_ref_masked TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ezpass_tags (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES ezpass_accounts(id) ON DELETE SET NULL,
  tag_number TEXT,
  status TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tag_assignments (
  id TEXT PRIMARY KEY,
  tag_id TEXT NOT NULL REFERENCES ezpass_tags(id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  from_date TEXT NOT NULL,
  to_date TEXT
);

CREATE TABLE IF NOT EXISTS violations (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL, -- nyc_open_data | manual | ocr | nj_manual
  source_ref TEXT, -- summons number etc.
  person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
  vehicle_id TEXT REFERENCES vehicles(id) ON DELETE SET NULL,
  plate TEXT,
  plate_state TEXT,
  kind TEXT, -- parking | camera | moving
  jurisdiction TEXT,
  issued_at TEXT,
  due_date TEXT,
  description TEXT,
  fine_amount REAL,
  penalty_amount REAL,
  interest_amount REAL,
  amount_due REAL,
  status TEXT, -- open | paid | dismissed | disputed
  raw_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL, -- license_front | license_back | registration | insurance | title | ticket | other
  filename TEXT,
  mime TEXT,
  storage TEXT, -- r2 | drive | local_data_url
  storage_key TEXT,
  person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
  vehicle_id TEXT REFERENCES vehicles(id) ON DELETE SET NULL,
  license_id TEXT REFERENCES licenses(id) ON DELETE SET NULL,
  registration_id TEXT REFERENCES registrations(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS import_jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL, -- license | registration | plate_lookup | vin_decode
  status TEXT NOT NULL DEFAULT 'pending', -- pending | needs_review | applied | rejected
  input_json TEXT,
  result_json TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  detail_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_licenses_person ON licenses(person_id);
CREATE INDEX IF NOT EXISTS idx_plates_vehicle ON plates(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_plates_plate ON plates(plate);
CREATE INDEX IF NOT EXISTS idx_violations_plate ON violations(plate);
CREATE INDEX IF NOT EXISTS idx_violations_vehicle ON violations(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_violations_person ON violations(person_id);
CREATE INDEX IF NOT EXISTS idx_assignments_vehicle ON vehicle_assignments(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
