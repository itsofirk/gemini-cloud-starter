import { enforcePasscodeGate, jsonResponse } from "./auth.js";

function sanitizeStateId(raw) {
  const s = String(raw || "main").trim();
  return /^[a-zA-Z0-9_.:-]{1,64}$/.test(s) ? s : "main";
}

async function handleGetState(url, env) {
  const appSlug = String(env.APP_SLUG || "default");
  const stateId = sanitizeStateId(url.searchParams.get("key"));

  const row = await env.DB.prepare(
    "SELECT payload, updated_at FROM app_state WHERE app_slug = ? AND id = ?"
  )
    .bind(appSlug, stateId)
    .first();

  if (!row) {
    return jsonResponse({ exists: false, payload: null, updatedAt: null });
  }

  let parsed;
  try {
    parsed = JSON.parse(row.payload);
  } catch (err) {
    console.error(
      JSON.stringify({ event: "state_parse_error", appSlug, stateId, message: err.message })
    );
    return jsonResponse({ error: "Stored state is corrupted" }, 500);
  }

  return jsonResponse({
    exists: true,
    payload: parsed,
    updatedAt: row.updated_at,
  });
}

async function handlePutState(request, url, env) {
  const appSlug = String(env.APP_SLUG || "default");
  const stateId = sanitizeStateId(url.searchParams.get("key"));

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const payload = body?.payload;
  if (payload === undefined || payload === null || typeof payload !== "object") {
    return jsonResponse({ error: "Body must include a JSON object payload" }, 400);
  }

  const force = body?.force === true;
  const hasExpected = Object.prototype.hasOwnProperty.call(body, "expectedUpdatedAt");
  const expectedUpdatedAt = body?.expectedUpdatedAt ?? null;

  if (!force && hasExpected) {
    const existing = await env.DB.prepare(
      "SELECT payload, updated_at FROM app_state WHERE app_slug = ? AND id = ?"
    )
      .bind(appSlug, stateId)
      .first();

    if (existing && existing.updated_at !== expectedUpdatedAt) {
      let serverPayload = null;
      try {
        serverPayload = JSON.parse(existing.payload);
      } catch {}
      return jsonResponse(
        {
          error: "Conflict",
          serverUpdatedAt: existing.updated_at,
          serverPayload,
        },
        409
      );
    }
  }

  const serialized = JSON.stringify(payload);
  const updatedAt = Date.now();

  await env.DB.prepare(
    `INSERT INTO app_state (app_slug, id, payload, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(app_slug, id) DO UPDATE SET
       payload = excluded.payload,
       updated_at = excluded.updated_at`
  )
    .bind(appSlug, stateId, serialized, updatedAt)
    .run();

  return jsonResponse({ ok: true, updatedAt });
}

export default {
  async fetch(request, env) {
    if (env.REQUIRE_AUTH !== "false") {
      const authRes = await enforcePasscodeGate(request, env);
      if (authRes) return authRes;
    }

    const url = new URL(request.url);
    if (url.pathname === "/api/state") {
      try {
        if (request.method === "GET") return await handleGetState(url, env);
        if (request.method === "PUT") return await handlePutState(request, url, env);
        return jsonResponse({ error: "Method not allowed" }, 405);
      } catch (err) {
        console.error(
          JSON.stringify({
            event: "api_state_error",
            appSlug: env.APP_SLUG,
            method: request.method,
            message: err?.message || String(err),
          })
        );
        return jsonResponse({ error: "Database error" }, 500);
      }
    }

    if (url.pathname.startsWith("/api/")) {
      return jsonResponse({ error: "Not found" }, 404);
    }

    return env.ASSETS.fetch(request);
  },
};
