export function id(prefix) {
  return `${prefix}-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

export async function audit(env, { actorUserId, action, targetType, targetId, detail }) {
  await env.DB.prepare(
    `INSERT INTO audit_events (id, actor_user_id, action, target_type, target_id, detail_json)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(id("aud"), actorUserId || null, action, targetType || null, targetId || null, detail ? JSON.stringify(detail) : null)
    .run();
}

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

export function bad(message, status = 400) {
  return json({ ok: false, error: message }, status);
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function cookieGet(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const parts = raw.split(/;\s*/);
  for (const p of parts) {
    const i = p.indexOf("=");
    if (i > 0 && p.slice(0, i) === name) return decodeURIComponent(p.slice(i + 1));
  }
  return null;
}

export function sessionCookie(token, maxAgeSec = 60 * 60 * 24 * 30) {
  return `dmv_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

export async function requireUser(env, request) {
  const token = cookieGet(request, "dmv_session") || request.headers.get("x-dmv-session");
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.role, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ?`
  )
    .bind(token)
    .first();
  if (!row) return null;
  if (row.expires_at && Date.parse(row.expires_at + "Z") < Date.now()) return null;
  return row;
}
