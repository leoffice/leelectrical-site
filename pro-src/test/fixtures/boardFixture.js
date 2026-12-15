// Synthetic large job sets for board perf / parity tests. SYNTHETIC — never
// real customers. Shapes follow the live slim job projection (jobsdata).

const FIRST = ["Meir", "Yossi", "Chaim", "Dovid", "Shmuel", "Moshe", "Levi", "Aron", "Baruch", "Eli"];
const LAST = ["Kabakov", "Hackner", "Cohen", "Kivman", "Tal", "Gold", "Weiss", "Stern", "Katz", "Roth"];
const STREETS = ["Kingston Ave", "Eastern Pkwy", "Crown St", "Montgomery St", "Empire Blvd", "Albany Ave"];

function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * makeBoardJobs(n) — n jobs over ~0.4n customers with a realistic mix:
 * ~55% name-only ("c:"), ~35% QBO-linked ("q:"), ~5% clientGroup ("g:"),
 * ~5% subs under ~n/200 parent management companies, 10% archived,
 * ~50% invoiced, ~30% with open balance, payments with refs.
 */
export function makeBoardJobs(n, seed = 7) {
  const rnd = seeded(seed);
  const custCount = Math.max(1, Math.floor(n * 0.4));
  const parentCount = Math.max(1, Math.floor(n / 200));
  const jobs = [];
  for (let i = 0; i < n; i++) {
    const c = i % custCount;
    const person = `${FIRST[c % FIRST.length]} ${LAST[(c * 7) % LAST.length]}`;
    const name = c % 5 === 0 ? `${person} ${c}` : `${LAST[(c * 3) % LAST.length]} Holdings ${c}`;
    const kind = c % 20; // per-customer stable key kind
    const job = {
      id: "J-" + i,
      customer: name,
      businessName: c % 3 === 0 ? name : "",
      personName: c % 4 === 0 ? person : "",
      title: ["Panel upgrade", "Service call", "Violation removal", "New outlets", "Lighting"][i % 5],
      address: `${100 + (c % 900)} ${STREETS[c % STREETS.length]}, Brooklyn`,
      serviceAddress: `${100 + (c % 900)} ${STREETS[c % STREETS.length]}, Brooklyn`,
      notes: "",
      status: {},
      invoiceHistory: [],
      updatedAt: 1719000000000 + i * 60000,
      createdAt: 1718000000000 + i * 60000,
    };
    if (kind < 7) job.qboCustomerId = String(1000 + c);
    else if (kind === 7) job.clientGroup = "grp-" + c;
    if (kind === 8) {
      // sub under a parent management company
      const p = c % parentCount;
      job.parentQboCustomerId = String(90000 + p);
      job.parentCustomerName = `Mgmt Co ${p}`;
      job.qboCustomerId = String(50000 + c);
    }
    if (kind === 9 && i % 2 === 0) {
      // direct-to-parent job (customer IS the management company)
      const p = c % parentCount;
      job.customer = `Mgmt Co ${p}`;
      job.businessName = `Mgmt Co ${p}`;
      job.qboCustomerId = String(90000 + p);
    }
    if (i % 2 === 0) {
      job.invoiceNo = String(250000 + i);
      job.amount = "$" + (500 + (i % 40) * 100);
      job.status = { Invoiced: { d: "2026-07-01" } };
      if (i % 3 === 0) {
        job.paid = true;
        job.payments = [{ amount: 500 + (i % 40) * 100, ref: "ZL" + (700000 + i), date: "2026-07-05" }];
      } else if (i % 5 === 0) {
        job.payments = [{ amount: 100, ref: "CHK" + (1000 + i), date: "2026-07-05" }];
      }
    } else if (i % 3 === 0) {
      job.estimateNo = String(200000 + i);
      job.amount = "$" + (800 + (i % 30) * 100);
    }
    if (rnd() < 0.1) job._archived = true;
    if (rnd() < 0.005) job._deleted = true;
    jobs.push(job);
  }
  return jobs;
}

/** QBO index rows matching the fixture's parent/sub links. */
export function makeQboIndex(n) {
  const parentCount = Math.max(1, Math.floor(n / 200));
  const out = [];
  for (let p = 0; p < parentCount; p++) {
    out.push({ id: String(90000 + p), name: `Mgmt Co ${p}`, businessName: `Mgmt Co ${p}` });
  }
  return out;
}
