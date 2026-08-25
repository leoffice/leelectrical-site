import { audit, bad, id, json, readJson, requireUser, sessionCookie } from "../_lib/db.js";

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "";

  if (request.method === "GET" && action === "me") {
    const user = await requireUser(env, request);
    if (!user) return json({ ok: true, user: null });
    return json({
      ok: true,
      user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role },
    });
  }

  if (request.method === "POST" && action === "login") {
    const body = await readJson(request);
    const email = String(body?.email || "")
      .trim()
      .toLowerCase();
    const displayName = String(body?.displayName || body?.name || "").trim();
    if (!email || !email.includes("@")) return bad("Enter an email");

    let user = await env.DB.prepare(`SELECT * FROM users WHERE email = ?`).bind(email).first();
    if (!user) {
      // Soft launch: allow creating named users without password; first admin stays seeded
      const role = email === "admin@admin.com" ? "admin" : "editor";
      const uid = id("user");
      await env.DB.prepare(
        `INSERT INTO users (id, email, display_name, role) VALUES (?, ?, ?, ?)`
      )
        .bind(uid, email, displayName || email.split("@")[0], role)
        .run();
      user = await env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(uid).first();
    } else if (displayName && displayName !== user.display_name) {
      await env.DB.prepare(`UPDATE users SET display_name = ? WHERE id = ?`)
        .bind(displayName, user.id)
        .run();
      user.display_name = displayName;
    }

    const token = id("sess");
    const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString().slice(0, 19).replace("T", " ");
    await env.DB.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)`)
      .bind(token, user.id, expires)
      .run();
    await env.DB.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`).bind(user.id).run();
    await audit(env, { actorUserId: user.id, action: "login", targetType: "user", targetId: user.id });

    return json(
      {
        ok: true,
        user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role },
        token,
      },
      200,
      { "Set-Cookie": sessionCookie(token) }
    );
  }

  if (request.method === "POST" && action === "logout") {
    const user = await requireUser(env, request);
    const token = request.headers.get("x-dmv-session");
    if (token) {
      await env.DB.prepare(`DELETE FROM sessions WHERE token = ?`).bind(token).run();
    }
    if (user) await audit(env, { actorUserId: user.id, action: "logout", targetType: "user", targetId: user.id });
    return json({ ok: true }, 200, {
      "Set-Cookie": "dmv_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
    });
  }

  return bad("Unknown auth action", 404);
}
