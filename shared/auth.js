const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const textEncoder = new TextEncoder();

export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function toBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

async function hmacSign(key, message) {
  const sig = await crypto.subtle.sign("HMAC", key, textEncoder.encode(message));
  return new Uint8Array(sig);
}

async function timingSafeStringEqual(a, b, key) {
  const [da, db] = await Promise.all([hmacSign(key, a), hmacSign(key, b)]);
  let diff = 0;
  for (let i = 0; i < da.length; i++) {
    diff |= da[i] ^ db[i];
  }
  return diff === 0;
}

function cookieNameFor(env) {
  const slug = String(env.APP_SLUG || "app").replace(/[^a-zA-Z0-9_-]/g, "_");
  return `gapp_session_${slug}`;
}

async function createSessionToken(secret) {
  const key = await importHmacKey(secret);
  const expMs = Date.now() + SESSION_TTL_SECONDS * 1000;
  const sig = await hmacSign(key, String(expMs));
  return `${expMs}.${toBase64Url(sig)}`;
}

async function verifySessionToken(token, secret) {
  if (!token || typeof token !== "string") return false;
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0) return false;
  const expStr = token.slice(0, dotIdx);
  const expMs = Number(expStr);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return false;

  const key = await importHmacKey(secret);
  const expectedSig = toBase64Url(await hmacSign(key, expStr));
  return timingSafeStringEqual(token.slice(dotIdx + 1), expectedSig, key);
}

function getCookie(request, name) {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const k = part.slice(0, eqIdx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(eqIdx + 1).trim());
    }
  }
  return null;
}

function buildSessionCookie(name, value, isHttps, maxAgeSeconds) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

function renderLoginPage({ title = "Gemini App", errorMessage = "", configured = true } = {}) {
  const safeTitle = escapeHtml(title);
  const body = configured
    ? `
      <form method="POST" action="/auth/login" class="form">
        <label for="passcode" class="label">קוד גישה אישי</label>
        <input
          id="passcode"
          name="passcode"
          type="password"
          inputmode="numeric"
          autocomplete="current-password"
          required
          autofocus
          placeholder="••••••••"
          class="input"
        />
        ${errorMessage ? `<p class="error">${escapeHtml(errorMessage)}</p>` : ""}
        <button type="submit" class="btn">כניסה</button>
      </form>
    `
    : `<p class="error">הגישה טרם הוגדרה בשרת (חסרים סודות APP_PASSCODE / SESSION_SECRET).</p>`;

  const html = `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="theme-color" content="#070b14" />
  <title>${safeTitle} — כניסה</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      padding: 20px; background: #070b14; color: #f1f5f9;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .card {
      width: 100%; max-width: 380px; background: #0d1321; border: 1px solid #1e293b;
      border-radius: 22px; padding: 28px 22px; box-shadow: 0 24px 50px rgba(0, 0, 0, 0.55);
    }
    h1 { margin: 0 0 18px; font-size: 19px; font-weight: 800; letter-spacing: -0.02em; }
    .form { display: flex; flex-direction: column; gap: 12px; }
    .label { font-size: 13px; color: #94a3b8; font-weight: 600; }
    .input {
      width: 100%; padding: 13px 14px; border-radius: 12px; border: 1px solid #334155;
      background: #070b14; color: #fff; font-size: 18px; letter-spacing: 0.2em;
      text-align: center; outline: none;
    }
    .input:focus { border-color: #10b981; }
    .btn {
      margin-top: 4px; width: 100%; padding: 13px 16px; border: 0; border-radius: 12px;
      background: linear-gradient(to left, #10b981, #14b8a6); color: #020617;
      font-size: 15px; font-weight: 800; cursor: pointer;
    }
    .error {
      margin: 0; padding: 9px 12px; border-radius: 10px;
      background: rgba(244, 63, 94, 0.12); border: 1px solid rgba(244, 63, 94, 0.35);
      color: #fda4af; font-size: 12px; font-weight: 600; text-align: center;
    }
  </style>
</head>
<body>
  <main class="card">
    <h1>${safeTitle}</h1>
    ${body}
  </main>
</body>
</html>`;

  return new Response(html, {
    status: configured ? 401 : 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Enforces signed-cookie passcode auth. Returns a Response if intercepted (login/logout/401/503),
 * or null if the request is authenticated and should proceed.
 */
export async function enforcePasscodeGate(request, env) {
  const url = new URL(request.url);
  const title = env.APP_TITLE || env.APP_SLUG || "Gemini App";
  const cookieName = cookieNameFor(env);
  const isHttps = url.protocol === "https:";

  if (!env.APP_PASSCODE || !env.SESSION_SECRET) {
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) {
      return jsonResponse({ error: "Auth secrets not configured" }, 503);
    }
    return renderLoginPage({ title, configured: false });
  }

  if (url.pathname === "/auth/login" && request.method === "POST") {
    const contentType = request.headers.get("content-type") || "";
    let passcode = "";
    let isJson = false;

    if (contentType.includes("application/json")) {
      isJson = true;
      try {
        const body = await request.json();
        passcode = typeof body?.passcode === "string" ? body.passcode : "";
      } catch {
        return jsonResponse({ error: "Invalid JSON" }, 400);
      }
    } else {
      try {
        const form = await request.formData();
        const raw = form.get("passcode");
        passcode = typeof raw === "string" ? raw : "";
      } catch {
        return jsonResponse({ error: "Invalid form submission" }, 400);
      }
    }

    const key = await importHmacKey(env.SESSION_SECRET);
    const ok = await timingSafeStringEqual(passcode, env.APP_PASSCODE, key);

    if (!ok) {
      await new Promise((r) => setTimeout(r, 400));
      if (isJson) return jsonResponse({ error: "Invalid passcode" }, 401);
      return new Response(null, {
        status: 303,
        headers: { Location: "/?err=1", "Cache-Control": "no-store" },
      });
    }

    const token = await createSessionToken(env.SESSION_SECRET);
    const cookie = buildSessionCookie(cookieName, token, isHttps, SESSION_TTL_SECONDS);

    if (isJson) {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "Set-Cookie": cookie,
        },
      });
    }

    return new Response(null, {
      status: 303,
      headers: { Location: "/", "Cache-Control": "no-store", "Set-Cookie": cookie },
    });
  }

  if (url.pathname === "/auth/logout" && request.method === "POST") {
    return new Response(null, {
      status: 303,
      headers: {
        Location: "/",
        "Cache-Control": "no-store",
        "Set-Cookie": buildSessionCookie(cookieName, "", isHttps, 0),
      },
    });
  }

  const sessionToken = getCookie(request, cookieName);
  const authenticated = await verifySessionToken(sessionToken, env.SESSION_SECRET);

  if (!authenticated) {
    if (url.pathname.startsWith("/api/")) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    const errMsg = url.searchParams.get("err") ? "קוד הגישה שגוי, נסה שוב" : "";
    return renderLoginPage({ title, errorMessage: errMsg, configured: true });
  }

  return null;
}
