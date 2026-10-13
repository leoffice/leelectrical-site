// Reject a presented x-le-agent-key that is not the fleet secret.
// Header absent → allow (browser and same-origin calls do not send it).
// Header present → the value must match. Empty or unknown → 401.
// Fail closed when a key is presented and the secret is not configured.

function bytes(s) {
  return new TextEncoder().encode(String(s));
}

function safeEqual(a, b) {
  const ba = bytes(a);
  const bb = bytes(b);
  if (ba.byteLength !== bb.byteLength || ba.byteLength === 0) return false;
  // Byte XOR only. The Web Crypto compare throws on the edge runtime and
  // turned a same-length key into a worker error instead of a deny.
  let diff = 0;
  for (let i = 0; i < ba.byteLength; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

/**
 * @param {Headers|null|undefined} headers
 * @returns {string|null} presented key, or null when the header is absent
 */
export function readPresentedAgentKey(headers) {
  if (!headers || typeof headers.get !== "function") return null;
  if (typeof headers.has === "function" && !headers.has("x-le-agent-key")) return null;
  const value = headers.get("x-le-agent-key");
  if (value == null) return null;
  return String(value);
}

/** True when the request may continue. */
export function agentKeyAllowed(presented, secret) {
  if (presented == null) return true;
  const sec = String(secret || "");
  if (!sec) return false;
  return safeEqual(String(presented), sec);
}

export function agentKeyDenyResponse(presented, secret) {
  if (agentKeyAllowed(presented, secret)) return null;
  return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
    status: 401,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
  });
}
