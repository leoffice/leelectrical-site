import { describe, it, expect, beforeEach } from "vitest";
import {
  __resetNotificationRail,
  clearNotificationOpen,
  getNotificationRailSnapshot,
  requestNotificationOpen,
  setNotificationBucket,
  setNotificationRailExpanded,
  subscribeNotificationOpen,
  subscribeNotificationRail,
} from "../src/lib/notificationRail.js";

describe("notificationRail", () => {
  beforeEach(() => {
    __resetNotificationRail();
  });

  it("publishes bucket counts and items", () => {
    setNotificationBucket("transaction", [
      { id: "p1", title: "Zelle $500", subtitle: "From Abe" },
    ]);
    setNotificationBucket("todo", [{ id: "t1", title: "Reminder", subtitle: "Call back" }]);
    setNotificationBucket("notifying", [
      { id: "done:1", title: "Already on your calendar" },
    ]);
    const snap = getNotificationRailSnapshot();
    expect(snap.counts).toEqual({ notifying: 1, todo: 1, transaction: 1 });
    expect(snap.transaction[0].title).toMatch(/Zelle/);
  });

  it("opens an item and notifies listeners", () => {
    const opens = [];
    const unsub = subscribeNotificationOpen((req) => opens.push(req));
    setNotificationBucket("transaction", [{ id: "p9", title: "Check" }]);
    requestNotificationOpen("transaction", "p9");
    expect(opens.at(-1)).toEqual({ bucket: "transaction", id: "p9" });
    expect(getNotificationRailSnapshot().expanded).toBe("transaction");
    clearNotificationOpen();
    expect(getNotificationRailSnapshot().openReq).toBe(null);
    unsub();
  });

  it("expands and collapses", () => {
    const snaps = [];
    const unsub = subscribeNotificationRail((s) => snaps.push(s.expanded));
    setNotificationRailExpanded("todo");
    expect(getNotificationRailSnapshot().expanded).toBe("todo");
    setNotificationRailExpanded(null);
    expect(getNotificationRailSnapshot().expanded).toBe(null);
    unsub();
  });
});
