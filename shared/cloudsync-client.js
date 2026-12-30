(function (global) {
  "use strict";

  const PULL_COOLDOWN_MS = 3000;
  let lastPullAt = 0;
  let savingInFlight = false;

  function resolveSlug(opts) {
    return (opts && opts.slug) || global.__APP_SLUG__ || "app";
  }

  function keysFor(slug) {
    return {
      cache: `${slug}_state_cache_v1`,
      dirty: `${slug}_dirty`,
      updatedAt: `${slug}_updated_at`,
    };
  }

  function apiUrl(opts) {
    const key = (opts && opts.key) || "main";
    return `/api/state?key=${encodeURIComponent(key)}`;
  }

  function isValidStatePayload(payload) {
    return payload !== null && typeof payload === "object" && !Array.isArray(payload);
  }

  function readLocal(slug) {
    const k = keysFor(slug);
    let cache = null;
    try {
      const raw = global.localStorage.getItem(k.cache);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (isValidStatePayload(parsed)) cache = parsed;
      }
    } catch {
      cache = null;
    }
    const dirty = global.localStorage.getItem(k.dirty) === "1";
    const rawTs = global.localStorage.getItem(k.updatedAt);
    const updatedAt = rawTs !== null && rawTs !== "" && Number.isFinite(Number(rawTs)) ? Number(rawTs) : null;
    return { cache, dirty, updatedAt };
  }

  function writeLocalCache(slug, payload) {
    const k = keysFor(slug);
    try {
      global.localStorage.setItem(k.cache, JSON.stringify(payload));
    } catch {}
  }

  function setDirty(slug, dirty) {
    const k = keysFor(slug);
    try {
      if (dirty) global.localStorage.setItem(k.dirty, "1");
      else global.localStorage.removeItem(k.dirty);
    } catch {}
  }

  function setUpdatedAt(slug, ts) {
    const k = keysFor(slug);
    try {
      if (ts === null || ts === undefined) global.localStorage.removeItem(k.updatedAt);
      else global.localStorage.setItem(k.updatedAt, String(ts));
    } catch {}
  }

  function notifyStatus(onStatusChange, status, detail) {
    if (typeof onStatusChange === "function") {
      try {
        onStatusChange(status, detail);
      } catch {}
    }
  }

  function isAuthOrNonJsonFailure(res) {
    if (!res) return false;
    if (res.status === 401 || res.status === 403 || res.redirected) return true;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    return !ct.includes("application/json");
  }

  async function acceptServerState(payload, updatedAt, onRemoteState, onStatusChange, opts) {
    const slug = resolveSlug(opts);
    if (!isValidStatePayload(payload)) {
      notifyStatus(onStatusChange, "error", { reason: "invalid_payload" });
      return false;
    }
    writeLocalCache(slug, payload);
    setDirty(slug, false);
    setUpdatedAt(slug, updatedAt ?? null);
    if (typeof onRemoteState === "function") {
      onRemoteState(payload, { updatedAt: updatedAt ?? null, source: "remote" });
    }
    notifyStatus(onStatusChange, "synced", { updatedAt: updatedAt ?? null });
    return true;
  }

  async function save(stateObj, onStatusChange, opts) {
    const slug = resolveSlug(opts);
    if (!isValidStatePayload(stateObj)) {
      notifyStatus(onStatusChange, "error", { reason: "invalid_payload" });
      return { ok: false, error: "invalid_payload" };
    }

    writeLocalCache(slug, stateObj);
    setDirty(slug, true);
    notifyStatus(onStatusChange, "saving");

    savingInFlight = true;
    try {
      const local = readLocal(slug);
      const body = {
        payload: stateObj,
        expectedUpdatedAt: local.updatedAt,
      };
      if (opts && opts.force === true) {
        body.force = true;
      }

      const res = await global.fetch(apiUrl(opts), {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (res.status === 409) {
        let conflictData = null;
        try {
          conflictData = await res.json();
        } catch {}
        notifyStatus(onStatusChange, "conflict", conflictData);
        if (opts && typeof opts.onConflict === "function") {
          opts.onConflict(conflictData);
        }
        return { ok: false, status: 409, conflict: conflictData };
      }

      if (isAuthOrNonJsonFailure(res)) {
        notifyStatus(onStatusChange, "error", { status: res.status, reason: "auth_or_non_json" });
        return { ok: false, status: res.status, error: "auth_or_non_json" };
      }

      if (!res.ok) {
        notifyStatus(onStatusChange, "error", { status: res.status });
        return { ok: false, status: res.status, error: "http_error" };
      }

      const data = await res.json();
      setDirty(slug, false);
      setUpdatedAt(slug, data.updatedAt ?? Date.now());
      notifyStatus(onStatusChange, "synced", { updatedAt: data.updatedAt });
      return { ok: true, updatedAt: data.updatedAt };
    } catch (err) {
      notifyStatus(onStatusChange, "local-only", { message: err?.message || String(err) });
      return { ok: false, offline: true, error: err?.message || String(err) };
    } finally {
      savingInFlight = false;
    }
  }

  async function pullIfUpdated(onRemoteState, onStatusChange, opts) {
    const slug = resolveSlug(opts);
    const now = Date.now();
    if (!(opts && opts.force) && now - lastPullAt < PULL_COOLDOWN_MS) {
      return { skipped: true, reason: "cooldown" };
    }
    if (savingInFlight) {
      return { skipped: true, reason: "saving_in_flight" };
    }
    lastPullAt = now;

    try {
      const res = await global.fetch(apiUrl(opts), {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });

      if (isAuthOrNonJsonFailure(res)) {
        notifyStatus(onStatusChange, "error", { status: res.status, reason: "auth_or_non_json" });
        return { ok: false, status: res.status, error: "auth_or_non_json" };
      }

      if (!res.ok) {
        notifyStatus(onStatusChange, "error", { status: res.status });
        return { ok: false, status: res.status, error: "http_error" };
      }

      const data = await res.json();
      const local = readLocal(slug);

      if (!data.exists) {
        notifyStatus(onStatusChange, local.dirty ? "local-only" : "synced", { exists: false });
        return { ok: true, exists: false };
      }

      if (!isValidStatePayload(data.payload)) {
        notifyStatus(onStatusChange, "error", { reason: "invalid_remote_payload" });
        return { ok: false, error: "invalid_remote_payload" };
      }

      if (local.updatedAt === null || data.updatedAt !== local.updatedAt) {
        if (local.dirty && !(opts && opts.force)) {
          const conflictData = {
            serverUpdatedAt: data.updatedAt,
            serverPayload: data.payload,
          };
          notifyStatus(onStatusChange, "conflict", conflictData);
          if (opts && typeof opts.onConflict === "function") {
            opts.onConflict(conflictData);
          }
          return { ok: false, status: 409, conflict: conflictData };
        }
        await acceptServerState(data.payload, data.updatedAt, onRemoteState, onStatusChange, opts);
        return { ok: true, updated: true, updatedAt: data.updatedAt };
      }

      notifyStatus(onStatusChange, "synced", { updatedAt: data.updatedAt });
      return { ok: true, updated: false, updatedAt: data.updatedAt };
    } catch (err) {
      notifyStatus(onStatusChange, "local-only", { message: err?.message || String(err) });
      return { ok: false, offline: true, error: err?.message || String(err) };
    }
  }

  async function init(onRemoteState, onStatusChange, opts) {
    const slug = resolveSlug(opts);
    const local = readLocal(slug);

    if (local.cache && typeof onRemoteState === "function") {
      onRemoteState(local.cache, { updatedAt: local.updatedAt, source: "cache" });
    }

    if (local.dirty && local.cache) {
      return save(local.cache, onStatusChange, opts);
    }

    return pullIfUpdated(onRemoteState, onStatusChange, { ...(opts || {}), force: true });
  }

  global.CloudSync = {
    init,
    save,
    pullIfUpdated,
    acceptServerState,
    isValidStatePayload,
    isSavingInFlight: () => savingInFlight,
  };
})(typeof window !== "undefined" ? window : globalThis);
