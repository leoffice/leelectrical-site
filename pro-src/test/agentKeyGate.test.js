import { describe, expect, it } from "vitest";
import {
  agentKeyAllowed,
  agentKeyDenyResponse,
  readPresentedAgentKey,
} from "../../netlify/functions/lib/agentKeyGate.mjs";

const SECRET = "fleet-secret-value";

function headers(value) {
  const h = new Headers();
  if (value !== undefined) h.set("x-le-agent-key", value);
  return h;
}

describe("agent key gate", () => {
  it("allows a request that does not send the header", () => {
    expect(readPresentedAgentKey(headers())).toBe(null);
    expect(agentKeyAllowed(null, SECRET)).toBe(true);
    expect(agentKeyDenyResponse(null, SECRET)).toBe(null);
  });

  it("rejects a junk key", async () => {
    const presented = readPresentedAgentKey(headers("junk-not-a-real-key"));
    expect(presented).toBe("junk-not-a-real-key");
    expect(agentKeyAllowed(presented, SECRET)).toBe(false);
    const res = agentKeyDenyResponse(presented, SECRET);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toEqual({ ok: false, error: "unauthorized" });
    expect(JSON.stringify(body)).not.toContain("jobs");
  });

  it("rejects an empty key and a missing server secret", () => {
    expect(agentKeyAllowed("", SECRET)).toBe(false);
    expect(agentKeyAllowed("junk", "")).toBe(false);
    expect(agentKeyDenyResponse("junk", "").status).toBe(401);
  });

  it("classifies office read/write and read-only keys", async () => {
    const { classifyPresentedAgentKey } = await import("../../netlify/functions/lib/agentKeyGate.mjs");
    const opts = { fleet: "fleet-secret", writeKeys: ["office-rw"], readOnly: ["office-ro"] };
    expect(classifyPresentedAgentKey(null, opts)).toBe("absent");
    expect(classifyPresentedAgentKey("fleet-secret", opts)).toBe("fleet");
    expect(classifyPresentedAgentKey("office-rw", opts)).toBe("office");
    expect(classifyPresentedAgentKey("office-rw", { ...opts, method: "POST" })).toBe("office");
    expect(classifyPresentedAgentKey("office-ro", { ...opts, method: "GET" })).toBe("office");
    expect(classifyPresentedAgentKey("office-ro", { ...opts, method: "POST" })).toBe("deny");
    expect(classifyPresentedAgentKey("junk-not-a-real-key", opts)).toBe("deny");
    expect(classifyPresentedAgentKey("office-rw", { fleet: "", writeKeys: [""], readOnly: [""] })).toBe("deny");
  });

  it("allows the real key only", () => {
    expect(agentKeyAllowed(SECRET, SECRET)).toBe(true);
    expect(agentKeyDenyResponse(SECRET, SECRET)).toBe(null);
    expect(agentKeyAllowed(SECRET + "x", SECRET)).toBe(false);
    expect(agentKeyAllowed("x" + SECRET, SECRET)).toBe(false);
    const sameLen = "b".repeat(SECRET.length);
    expect(sameLen).not.toBe(SECRET);
    expect(agentKeyAllowed(sameLen, SECRET)).toBe(false);
  });
});
