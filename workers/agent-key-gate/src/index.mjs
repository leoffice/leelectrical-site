import {
  agentKeyDenyResponse,
  readPresentedAgentKey,
} from "../../../netlify/functions/lib/agentKeyGate.mjs";

// Sits in front of the app functions. A junk x-le-agent-key never reaches job data.
// Requests that do not send the header are passed through unchanged.
function deny() {
  return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
    status: 401,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
  });
}

export default {
  async fetch(request, env) {
    try {
      const denied = agentKeyDenyResponse(
        readPresentedAgentKey(request.headers),
        env.LE_FLEET_AGENT_SECRET || env.FLEET_AGENT_SECRET || ""
      );
      if (denied) return denied;
    } catch {
      return deny();
    }
    return fetch(request);
  },
};
