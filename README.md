# Gemini Cloud Starter

Turn any Google Gemini web app (Canvas HTML or React) into a live, PIN-protected website backed by Cloudflare D1 cloud storage — right from Antigravity on Windows.

---

## 1. What You Need (One-Time Setup)

1. **Node.js (LTS)** — [nodejs.org](https://nodejs.org/)
2. **Git** — [git-scm.com](https://git-scm.com/)
3. **GitHub CLI (`gh`)** — [cli.github.com](https://cli.github.com/)
4. **A free Cloudflare account** — [dash.cloudflare.com](https://dash.cloudflare.com/)

*(Tip: If any of these are missing, `npm run doctor` in step 3 will tell you exactly what to install.)*

---

## 2. Clone & Install

Open **PowerShell** or **Command Prompt** and run:

```powershell
git clone <YOUR_REPO_URL> gemini-cloud-starter
cd gemini-cloud-starter
npm install
npm run install-skill
```

- `npm install` installs the helper tools (including Playwright for reading Gemini links).
- `npm run install-skill` installs the `/deploy-gemini-app` and `/load-gemini-web` skills into Antigravity.

---

## 3. Check Everything & Connect Your Accounts

Run the doctor check:

```powershell
npm run doctor
```

If anything is not signed in yet, run:

- **Cloudflare:** `npx wrangler login` (opens your browser to approve)
- **GitHub:** `gh auth login` (follow the quick prompts)
- **Cloud Database (D1):** `npm run setup:d1` (creates your free `gemini-apps-db` database automatically)

---

## 4. Deploy Your First Gemini App

1. Open this folder (`gemini-cloud-starter`) in **Antigravity**.
2. Paste a Gemini conversation link and type:
   ```text
   /deploy-gemini-app https://gemini.google.com/app/...
   ```
3. Antigravity will:
   - Extract the latest app from your Gemini chat
   - Ask you to confirm a short app name (slug)
   - Add Cloudflare D1 cloud sync, offline caching, and JSON backup/restore
   - Deploy it to Cloudflare Workers
   - Generate an **8-digit PIN** and copy it straight to your clipboard (never printed in chat)
   - Push the app to your GitHub repo

Open the live URL, paste your 8-digit PIN, and your app is ready to use on any device!
