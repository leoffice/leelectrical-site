// @vitest-environment jsdom
// Unit — customer identity helpers (bug #1 grouping key, bug #2 detector +
// permanent dismissal memory).
import { beforeEach, describe, expect, it } from "vitest";
import {
  clientKey,
  customerContactCompareRows,
  customerProfileFromJobs,
  dismissPair,
  findMergeSuggestion,
  hydrateDismissed,
  isDismissed,
  isMergeDecisionRemembered,
  isVoidCustomerName,
  mergeDecisionKeys,
  mergePairAlreadyResolved,
  isSnoozed,
  levenshtein,
  namesNearDuplicate,
  normalizeCustomer,
  pairId,
  snoozePair,
} from "../src/lib/customers.js";
import { customerProfileComplete, customerSyncCardClass } from "../src/lib/customerSync.js";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("isVoidCustomerName", () => {
  it("detects void word in customer names", () => {
    expect(isVoidCustomerName("Void Yossi Hackner")).toBe(true);
    expect(isVoidCustomerName("void - old card")).toBe(true);
    expect(isVoidCustomerName("Yossi Hackner")).toBe(false);
    expect(isVoidCustomerName("Avoid This Name")).toBe(false);
  });
});

describe("normalizeCustomer", () => {
  it("lowercases, trims, collapses spaces, strips trailing punctuation", () => {
    expect(normalizeCustomer("  Meir   KABAKOV. ")).toBe("meir kabakov");
    expect(normalizeCustomer("meir kabakov ")).toBe("meir kabakov");
    expect(normalizeCustomer("Bob,")).toBe("bob");
    expect(normalizeCustomer("A. B. Cohen Jr.!")).toBe("a. b. cohen jr");
    expect(normalizeCustomer("")).toBe("");
    expect(normalizeCustomer(null)).toBe("");
  });
});

describe("clientKey", () => {
  it("clientGroup wins, then qbo id, then normalized name, then job id", () => {
    expect(clientKey({ id: "a", clientGroup: "grp1", customer: "X Y" })).toBe("g:grp1");
    expect(clientKey({ id: "a", customer: "Meir Kabakov", qboCustomerId: "246" })).toBe("q:246");
    expect(clientKey({ id: "a", customer: "Meir Kabakov" })).toBe("c:meir kabakov");
    expect(clientKey({ id: "a", customer: "meir kabakov " })).toBe("c:meir kabakov");
    expect(clientKey({ id: "a" })).toBe("j:a");
  });
});

describe("levenshtein", () => {
  it("computes edit distance", () => {
    expect(levenshtein("kitten", "sitting")).toBe(3);
    expect(levenshtein("abc", "abc")).toBe(0);
    expect(levenshtein("", "ab")).toBe(2);
    expect(levenshtein("arthur koptiv", "arthur koptive")).toBe(1);
  });
});

describe("namesNearDuplicate", () => {
  it("positive pairs", () => {
    expect(namesNearDuplicate("Arthur koptiv", "Arthur Koptive")).toBe(true); // lev 1
    expect(namesNearDuplicate("Meir Kabakov", "Meir Kabakow")).toBe(true); // lev 1
    expect(namesNearDuplicate("Meir Kabakov", "Mier Kabakov")).toBe(true); // lev 2 (swap)
    expect(namesNearDuplicate("Meir Kabakov", "Kabakov")).toBe(false); // one-word name is not a match
    expect(namesNearDuplicate("Chaim", "Chaim Wiener")).toBe(false);
    expect(namesNearDuplicate("PERETZ CHEIN", "Peretz Chein LLC")).toBe(true); // contains
  });
  it("negative pairs", () => {
    expect(namesNearDuplicate("Meir Kabakov", "Meir Kabakov")).toBe(false); // identical = same key
    expect(namesNearDuplicate("Meir Kabakov", "meir kabakov ")).toBe(false); // identical after normalize
    expect(namesNearDuplicate("Joe", "Moe")).toBe(false); // too short for lev rule
    expect(namesNearDuplicate("Dan", "Dana")).toBe(false); // <=4 chars, overlap <5
    expect(namesNearDuplicate("Al", "Albert")).toBe(false); // overlap <5
    expect(namesNearDuplicate("Arthur koptiv", "Miriam Stern")).toBe(false);
    expect(namesNearDuplicate("", "Someone")).toBe(false);
  });
});

describe("snooze memory (lepro_merge_snooze)", () => {
  it("snoozePair hides pair for the session but not permanently", () => {
    expect(pairId("Arthur Koptive", "Arthur koptiv")).toBe("arthur koptiv|arthur koptive");
    expect(isSnoozed("Arthur koptiv", "Arthur Koptive")).toBe(false);
    snoozePair("Arthur koptiv", "Arthur Koptive");
    expect(isSnoozed("Arthur koptiv", "Arthur Koptive")).toBe(true);
    expect(JSON.parse(sessionStorage.getItem("lepro_merge_snooze"))).toEqual(["arthur koptiv|arthur koptive"]);
    expect(isDismissed("Arthur koptiv", "Arthur Koptive")).toBe(false);
  });
});

describe("dismissal memory (lepro_nomerge)", () => {
  it("hydrateDismissed merges server pairs into local storage", () => {
    dismissPair("Alpha Co", "Beta Co");
    hydrateDismissed(["gamma co|delta co", "arthur koptiv|arthur koptive"]);
    const stored = JSON.parse(localStorage.getItem("lepro_nomerge"));
    expect(stored).toContain("alpha co|beta co");
    expect(stored).toContain("gamma co|delta co");
    expect(stored).toContain("arthur koptiv|arthur koptive");
  });

  it("pairId is order-independent and persisted dismissals stick", () => {
    expect(pairId("Arthur Koptive", "Arthur koptiv")).toBe("arthur koptiv|arthur koptive");
    expect(isDismissed("Arthur koptiv", "Arthur Koptive")).toBe(false);
    dismissPair("Arthur koptiv", "Arthur Koptive");
    expect(isDismissed("Arthur koptiv", "Arthur Koptive")).toBe(true);
    expect(isDismissed("Arthur Koptive", "Arthur koptiv")).toBe(true); // reversed
    expect(JSON.parse(localStorage.getItem("lepro_nomerge"))).toEqual(["arthur koptiv|arthur koptive"]);
    dismissPair("Arthur Koptive", "Arthur koptiv"); // no dupes
    expect(JSON.parse(localStorage.getItem("lepro_nomerge"))).toHaveLength(1);
  });
});

describe("customerContactCompareRows", () => {
  it("builds side-by-side contact rows from two profiles", () => {
    const rows = customerContactCompareRows(
      { name: "Arthur koptiv", phone: "718-111", email: "a@k.com", billingAddress: "10 Main", serviceAddresses: ["20 Oak"] },
      { name: "Arthur Koptive", phone: "718-999", email: "b@k.com", billingAddress: "99 Pine", serviceAddresses: ["55 Elm"] }
    );
    expect(rows.map((r) => r.label)).toEqual(["Customer", "Phone", "Email", "Billing", "Service"]);
    expect(rows[0].left).toBe("Arthur koptiv");
    expect(rows[4].right).toBe("55 Elm");
  });
});

describe("customerProfileFromJobs", () => {
  it("aggregates contact fields and job lines from a customer's jobs", () => {
    const p = customerProfileFromJobs(
      [
        {
          id: "1",
          customer: "Arthur koptiv",
          businessName: "Arthur koptiv",
          personName: "Art",
          phone: "718-111-2222",
          email: "a@k.com",
          billingAddress: "10 Main",
          serviceAddress: "20 Oak",
          title: "Meter bank",
          amount: "$100",
        },
        {
          id: "2",
          customer: "Arthur koptiv",
          title: "Riser",
          invoiceNo: "251900",
          amount: "$200",
          serviceAddress: "30 Pine",
        },
      ],
      "Arthur koptiv"
    );
    expect(p.name).toBe("Arthur koptiv");
    expect(p.personName).toBe("Art");
    expect(p.phone).toBe("718-111-2222");
    expect(p.jobCount).toBe(2);
    expect(p.jobLines).toHaveLength(2);
    expect(p.jobLines[1]).toContain("251900");
    expect(p.serviceAddresses).toEqual(["20 Oak", "30 Pine"]);
  });
});

describe("findMergeSuggestion", () => {
  const jobs = () => [
    { id: "1", customer: "Arthur koptiv" },
    { id: "2", customer: "Arthur Koptive" },
    { id: "3", customer: "Zed Corp" },
  ];

  it("finds the near-duplicate pair with their jobs", () => {
    const s = findMergeSuggestion(jobs());
    expect(s).toBeTruthy();
    expect([s.a.name, s.b.name].sort()).toEqual(["Arthur Koptive", "Arthur koptiv"]);
    expect(s.a.jobs).toHaveLength(1);
    expect(s.b.jobs).toHaveLength(1);
  });

  it("same-key variants are NOT a pair; archived/deleted jobs are ignored", () => {
    expect(
      findMergeSuggestion([
        { id: "1", customer: "Meir Kabakov" },
        { id: "2", customer: "meir kabakov " },
      ])
    ).toBeNull();
    expect(
      findMergeSuggestion([
        { id: "1", customer: "Arthur koptiv" },
        { id: "2", customer: "Arthur Koptive", _archived: true },
      ])
    ).toBeNull();
  });

  it("dismissed pairs are never suggested again", () => {
    dismissPair("Arthur koptiv", "Arthur Koptive");
    expect(findMergeSuggestion(jobs())).toBeNull();
  });

  it("remembered contact decision survives rename of one side", () => {
    const a = { id: "1", customer: "Joe Smith", phone: "(718) 555-1234", qboCustomerId: "10" };
    const b = { id: "2", customer: "Joseph S", phone: "718-555-1234", qboCustomerId: "11" };
    expect(findMergeSuggestion([a, b])).toBeTruthy();
    dismissPair(a, b);
    expect(isMergeDecisionRemembered(a, b)).toBe(true);
    // Same phone / client keys after display-name change — still remembered
    const a2 = { ...a, customer: "Joseph Smith LLC" };
    const b2 = { ...b, customer: "J. S. Services" };
    expect(findMergeSuggestion([a2, b2])).toBeNull();
    expect(mergeDecisionKeys(a, b).some((k) => k.startsWith("ph:"))).toBe(true);
  });

  it("snoozed pairs are skipped until the next login clears session storage", () => {
    snoozePair("Arthur koptiv", "Arthur Koptive");
    expect(findMergeSuggestion(jobs())).toBeNull();
    sessionStorage.clear();
    expect(findMergeSuggestion(jobs())).toBeTruthy();
  });

  it("jobs already sharing a clientGroup are one key — no prompt", () => {
    expect(
      findMergeSuggestion([
        { id: "1", customer: "Arthur koptiv", clientGroup: "g1" },
        { id: "2", customer: "Arthur Koptive", clientGroup: "g1" },
      ])
    ).toBeNull();
  });

  it("parent/sub-linked jobs are not re-prompted", () => {
    const parent = { id: "1", customer: "Mgmt Holdings", qboCustomerId: "100" };
    const sub = { id: "2", customer: "Mgmt LLC", parentCustomerName: "Mgmt Holdings" };
    expect(mergePairAlreadyResolved(parent, sub)).toBe(true);
    expect(findMergeSuggestion([parent, sub])).toBeNull();
  });

  it("expanded scan: same phone across different names triggers contact match", () => {
    const s = findMergeSuggestion([
      { id: "1", customer: "Joe Smith", phone: "(718) 555-1234" },
      { id: "2", customer: "Joseph S", phone: "718-555-1234" },
    ]);
    expect(s).toBeTruthy();
    expect(s.reason).toBe("contact");
  });

  it("void-named cards are never merge candidates", () => {
    expect(
      findMergeSuggestion([
        { id: "1", customer: "Yossi Hackner", phone: "347-693-5123", email: "y@x.com" },
        { id: "2", customer: "Void Yossi Hackner", phone: "347-693-5123", email: "y@x.com" },
      ])
    ).toBeNull();
  });
});

describe("customerProfileComplete", () => {
  it("requires name, phone, email, and billing address", () => {
    expect(
      customerProfileComplete({
        name: "Acme",
        phone: "718-555-1111",
        email: "a@acme.com",
        billingAddress: "1 Main St",
      })
    ).toBe(true);
    expect(customerProfileComplete({ name: "Acme", email: "a@acme.com" })).toBe(false);
    expect(customerSyncCardClass({ name: "Acme", email: "a@acme.com" })).toContain("orange");
    expect(
      customerSyncCardClass({
        name: "Acme",
        phone: "718",
        email: "a@acme.com",
        billingAddress: "1 Main",
      })
    ).toContain("orange");
    expect(
      customerSyncCardClass({
        name: "Acme",
        phone: "718",
        email: "a@acme.com",
        billingAddress: "1 Main",
        qboCustomerId: "42",
      })
    ).toContain("emerald");
    expect(
      customerSyncCardClass(
        {
          name: "levi tester",
          phone: "718",
          email: "a@test.com",
          billingAddress: "1 Main",
          qboCustomerId: "1602",
        },
        { qboIndex: [{ id: "1", name: "Other" }] }
      )
    ).toContain("orange");
  });
});
