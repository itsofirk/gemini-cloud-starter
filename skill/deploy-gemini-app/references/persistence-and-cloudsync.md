# Persistence & CloudSync Guide

Use this pattern when adapting `apps/<slug>/public/index.html` so Gemini-generated apps sync reliably with Cloudflare D1 via `/api/state` and `/shared/cloudsync-client.js`.

---

## 1. Single Serializable State Object

Keep all user data in one plain JSON-serializable object (no functions, DOM nodes, or `Map`/`Set` instances):

```js
const DEFAULT_STATE = {
  items: [],
  settings: {},
  updatedAt: null,
};
```

Write a strict validator so corrupted or partial payloads never overwrite good data:

```js
function isValidStatePayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return false;
  }
  // Check required top-level fields for this specific app
  return Array.isArray(payload.items);
}
```

---

## 2. Three-Key `localStorage` Cache

Namespace keys per app slug so apps never collide:

```js
const STORAGE_KEYS = {
  data: `gapp_${APP_SLUG}_data`,
  version: `gapp_${APP_SLUG}_version`,
  dirty: `gapp_${APP_SLUG}_dirty`,
};
```

- `data`: JSON string of the latest state.
- `version`: Integer version from the server (`0` before first save).
- `dirty`: `"1"` when local edits have not yet been confirmed by `/api/state`, `"0"` otherwise.

---

## 3. `window.CloudSync` Integration

1. Load `/shared/cloudsync-client.js` (provided by the starter template) before your app script.
2. On startup:
   - Read cached `data` and `version` from `localStorage` so the UI renders immediately.
   - Call `CloudSync.load()` to fetch `{ state, version }` from `/api/state`.
   - If the server has newer data and local `dirty !== "1"`, update local state + `localStorage` and re-render.
   - If `dirty === "1"`, attempt to push local state to `/api/state`.

---

## 4. Debounced Save & In-Flight Guard

- Debounce user edits by `250ms` before calling `CloudSync.save(state, version)`.
- Track `isSavingInFlight` so overlapping saves are queued rather than racing:

```js
let saveTimer = null;
let isSavingInFlight = false;
let pendingSave = false;

function scheduleSave() {
  localStorage.setItem(STORAGE_KEYS.data, JSON.stringify(appState));
  localStorage.setItem(STORAGE_KEYS.dirty, "1");
  updateSyncBadge("saving");

  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 250);
}

async function flushSave() {
  if (isSavingInFlight) {
    pendingSave = true;
    return;
  }
  isSavingInFlight = true;
  try {
    const currentVersion = Number(localStorage.getItem(STORAGE_KEYS.version) || "0");
    const res = await window.CloudSync.save(appState, currentVersion);
    if (res.status === 409) {
      showConflictDialog(res.serverState, res.serverVersion);
      return;
    }
    localStorage.setItem(STORAGE_KEYS.version, String(res.version));
    localStorage.setItem(STORAGE_KEYS.dirty, "0");
    updateSyncBadge("synced");
  } catch (err) {
    updateSyncBadge("offline");
  } finally {
    isSavingInFlight = false;
    if (pendingSave) {
      pendingSave = false;
      flushSave();
    }
  }
}
```

---

## 5. Lifecycle Sync (`online`, `visibilitychange`, `focus`)

Re-sync automatically when the user comes back online or switches back to the tab:

```js
window.addEventListener("online", () => syncFromCloud());
window.addEventListener("focus", () => syncFromCloud());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    syncFromCloud();
  }
});
```

---

## 6. `409` Conflict Dialog

When `/api/state` returns HTTP `409`, another device saved a newer version. Present a clear modal/dialog with two choices:
1. **Use Cloud Version:** Replace local state with `serverState`, set `version = serverVersion`, `dirty = "0"`, and re-render.
2. **Keep My Changes:** Overwrite cloud using `serverVersion` as the base version and call `flushSave()`.

---

## 7. Sync Status Badge & JSON Backup / Restore

- **Status Badge:** Show a compact indicator (`Synced`, `Saving...`, `Offline`, or `Conflict`) in the header.
- **JSON Backup:** Export `appState` as a downloadable `<slug>-backup-YYYY-MM-DD.json` file.
- **JSON Restore:** Accept a `.json` file upload, validate with `isValidStatePayload`, apply to `appState`, and trigger `scheduleSave()`.
