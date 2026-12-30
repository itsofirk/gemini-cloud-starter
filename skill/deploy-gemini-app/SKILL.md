---
name: deploy-gemini-app
description: >-
  Extract the latest web app (Canvas HTML/React JSX or standalone code block)
  from a Google Gemini web conversation URL (https://gemini.google.com/app/...,
  gemini.google.com/share/..., or https://share.gemini.google/...), add it to
  this starter repository, and deploy it to Cloudflare Workers with D1 cloud
  storage and an 8-digit PIN lock.
---

# Deploy a Gemini Web App to Cloudflare

Use this skill whenever the user wants to turn a Google Gemini conversation URL (`gemini.google.com/app/...`, `gemini.google.com/share/...`, or `share.gemini.google/...`) into a live, PIN-protected web app on Cloudflare Workers.

Keep the tone calm, clear, and step-by-step. Never overwhelm the user with jargon, and never print or log secrets or PINs in chat.

---

## Guardrails

- **Stop if No App Exists:** If the conversation has no deployable web app (`exit 3`), stop and tell the user clearly. Never fabricate an app.
- **Secret & PIN Privacy:** Never generate, display, or log passcodes, PINs, tokens, or secrets in chat. `scripts/set-pin.mjs` handles PIN generation, clipboard copy, and Cloudflare secret upload directly on the user's machine.
- **Always Use D1 + 8-Digit PIN:** Every deployed app uses Cloudflare D1 (`d1-auth` mode) with an 8-digit PIN gate automatically.

---

## Workflow

### Step 0: Preflight Check

Run the repository doctor script from the starter repo root:

```bash
node scripts/doctor.mjs
```

If anything is missing, guide the user calmly **one step at a time**:
1. **Node.js / Git / GitHub CLI (`gh`):** Help them install the missing tool on Windows (e.g. `winget install OpenJS.NodeJS.LTS`, `winget install Git.Git`, `winget install GitHub.cli`).
2. **Wrangler / Cloudflare:** If not logged in, ask them to run `npx wrangler login` (opens a browser to sign in to their free Cloudflare account).
3. **GitHub Auth:** If `gh` is not logged in, ask them to run `gh auth login`.
4. **D1 Database:** If D1 is not configured yet, run `npm run setup:d1`.

Only proceed to Step 1 once `node scripts/doctor.mjs` passes.

---

### Step 1: Extract the Latest App

Run [extract-latest-app.mjs](./scripts/extract-latest-app.mjs) against the Gemini URL (`BypassSandbox: true` is required because Playwright launches Chrome and connects to `gemini.google.com`):

```bash
node <skillDir>/scripts/extract-latest-app.mjs "<GEMINI_URL>"
```

Handle the exit code:
- **Exit `2` (Google session expired or not signed in):** Do not retry in a loop. Ask the user to run the one-time interactive sign-in in their terminal:
  ```bash
  node <skillDir>/scripts/fetch-gemini-chat.mjs --login
  ```
  Once they sign in and close the browser, re-run Step 1.
- **Exit `3` (`hasApp: false`):** Clean up `workDir`, tell the user the conversation title and turn count, explain that no deployable web app was found, and **stop**.
- **Exit `0` (`hasApp: true`):** Parse the JSON summary (`artifactPath`, `filename`, `kind`, `byteLength`, `lineCount`, `usesFirebase`, `appTitle`, `suggestedSlug`, `workDir`).

---

### Step 2: Confirm the Worker Slug

Present a short, friendly summary of what was found:
- **App Title:** `<appTitle>` (`<filename>`, `<lineCount>` lines)
- **Storage & Security:** Cloudflare D1 cloud database + automatic 8-digit PIN lock
- **Suggested App Slug:** `<suggestedSlug>`

Ask the user to confirm `<suggestedSlug>` or type a different short lowercase name (letters, numbers, and hyphens only). Wait for confirmation before continuing.

---

### Step 3: Scaffold & Add Cloud Persistence

1. Run the scaffolder from the starter repo root:
   ```bash
   node scripts/scaffold-app.mjs --slug "<SLUG>" --title "<APP_TITLE>" --source-url "<GEMINI_URL>" --input "<ARTIFACT_PATH>" --overwrite
   ```
   *(For `.jsx`/`.tsx` apps, `scaffold-app.mjs` automatically bundles React and dependencies into `apps/<SLUG>/public/app.bundle.js` + `index.html`.)*

2. Read [references/persistence-and-cloudsync.md](./references/persistence-and-cloudsync.md) and adapt `apps/<SLUG>/public/index.html` so all app state persists reliably to Cloudflare D1:
   - Consolidate app state into a single serializable state object.
   - Add `isValidStatePayload` validation.
   - Integrate `window.CloudSync` with the 3-key `localStorage` cache (`data`, `version`, `dirty`).
   - Save with a `250ms` debounce and `isSavingInFlight` guard.
   - Sync on `online`, `visibilitychange`, and `focus` events.
   - Handle `409` version conflicts with a clear user dialog (Reload Cloud vs. Keep Local & Overwrite).
   - Include a subtle sync status badge and JSON backup/restore buttons.

---

### Step 4: Validate Locally

Run the app validator from the starter repo root:

```bash
node scripts/check-app.mjs "<SLUG>"
```

Fix any syntax, bundling, or Wrangler config errors before deploying.

---

### Step 5: Deploy, Set Auto-PIN & Push to GitHub

1. Deploy the Worker (`BypassSandbox: true`):
   ```bash
   npx wrangler deploy -c "apps/<SLUG>/wrangler.jsonc"
   ```
2. Generate and upload the 8-digit PIN + session secret (this copies the PIN to the user's clipboard and uploads secrets directly to Cloudflare without printing them):
   ```bash
   node scripts/set-pin.mjs "<SLUG>"
   ```
   Let the user know their 8-digit PIN has been copied to their clipboard and saved to Cloudflare.
3. Commit and push `apps/<SLUG>/` to GitHub (never commit `*backup*.json` or `.dev.vars`):
   ```bash
   git add "apps/<SLUG>/"
   git commit -m "Add <SLUG> app"
   git push
   ```

---

### Step 6: Verify & Clean Up

1. Verify the live Worker URL returns HTTP `401` (the PIN login page) when unauthenticated.
2. Remove the temporary `workDir` created in Step 1.
3. Share the live URL with the user and remind them that their 8-digit PIN is on their clipboard.
