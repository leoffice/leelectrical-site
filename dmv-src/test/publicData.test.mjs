import test from "node:test";
import assert from "node:assert/strict";
import { parseLicenseText, parseRegistrationText, decodeVin, nycOpenTicketsByPlate } from "../functions/_lib/publicData.js";

test("parseLicenseText reads AAMVA-ish lines", () => {
  const text = `
DCSKumer
DACLevi
DBB19900115
DAQ123456789
DCA D
DBA20301201
DBD20201201
DAJNY
DAG1474 East 10 Street
DAIBROOKLYN
DAK11230
`;
  const f = parseLicenseText(text);
  assert.equal(f.lastName, "Kumer");
  assert.equal(f.firstName, "Levi");
  assert.equal(f.licenseNumber, "123456789");
  assert.equal(f.state, "NY");
  assert.equal(f.expiryDate, "2030-12-01");
  assert.equal(f.dob, "1990-01-15");
  assert.match(f.fullName, /Levi/);
});

test("parseRegistrationText finds VIN and plate", () => {
  const text = `NY REGISTRATION\nPLATE: ABC1234\nVIN: 5YJ3E1EA1KF000000\nEXP 12/31/2026`;
  const f = parseRegistrationText(text);
  assert.equal(f.plate, "ABC1234");
  assert.equal(f.vin, "5YJ3E1EA1KF000000");
  assert.equal(f.state, "NY");
});

test("decodeVin hits NHTSA", async () => {
  const r = await decodeVin("5YJ3E1EA1KF000000");
  assert.equal(r.ok, true);
  assert.equal(r.make, "TESLA");
});

test("nycOpenTicketsByPlate returns structure", async () => {
  const r = await nycOpenTicketsByPlate("LLL9087", "NY");
  assert.equal(r.ok, true);
  assert.equal(r.source, "nyc_open_data_nc67-uf89");
  assert.ok(Array.isArray(r.tickets));
});
