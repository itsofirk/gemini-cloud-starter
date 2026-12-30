#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const IS_WIN = process.platform === "win32";

function runCheck(cmd, args) {
  return spawnSync(cmd, args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    shell: IS_WIN,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function findBrowserOnSystem() {
  if (IS_WIN) {
    const candidates = [
      path.join(process.env["PROGRAMFILES"] || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
      path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
      path.join(process.env["LOCALAPPDATA"] || "", "Google", "Chrome", "Application", "chrome.exe"),
      path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(process.env["PROGRAMFILES"] || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
    ];
    for (const p of candidates) {
      if (p && fs.existsSync(p)) return p;
    }
  } else if (process.platform === "darwin") {
    const candidates = [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
  }
  const pwDir = path.join(REPO_ROOT, "node_modules", "playwright");
  if (fs.existsSync(pwDir)) return "playwright (installed in node_modules)";
  return null;
}

function main() {
  const results = [];
  let allOk = true;

  function record(ok, label, detail, fix) {
    results.push({ ok, label, detail, fix });
    if (!ok) allOk = false;
  }

  // 1. Node >= 18
  const major = Number(process.versions.node.split(".")[0]);
  record(
    major >= 18,
    "Node.js >= 18",
    `v${process.versions.node}`,
    "winget install OpenJS.NodeJS.LTS"
  );

  // 2. git
  const gitRes = runCheck("git", ["--version"]);
  record(
    gitRes.status === 0,
    "Git",
    gitRes.status === 0 ? gitRes.stdout.trim() : "not found",
    "winget install Git.Git"
  );

  // 3. gh CLI
  const ghRes = runCheck("gh", ["--version"]);
  record(
    ghRes.status === 0,
    "GitHub CLI (gh)",
    ghRes.status === 0 ? ghRes.stdout.split("\n")[0].trim() : "not found",
    "winget install GitHub.cli"
  );

  // 4. gh auth status
  const ghAuth = ghRes.status === 0 ? runCheck("gh", ["auth", "status"]) : { status: 1 };
  record(
    ghAuth.status === 0,
    "GitHub CLI authenticated",
    ghAuth.status === 0 ? "logged in" : "not logged in",
    "gh auth login"
  );

  // 5. node_modules
  const hasNodeModules = fs.existsSync(path.join(REPO_ROOT, "node_modules"));
  record(
    hasNodeModules,
    "npm dependencies (node_modules)",
    hasNodeModules ? "installed" : "missing",
    "npm install"
  );

  // 6. wrangler
  const wranglerRes = runCheck("npx", ["wrangler", "--version"]);
  record(
    wranglerRes.status === 0,
    "Wrangler CLI",
    wranglerRes.status === 0 ? wranglerRes.stdout.trim() : "not available",
    "npm install"
  );

  // 7. wrangler whoami
  const whoamiRes = wranglerRes.status === 0 ? runCheck("npx", ["wrangler", "whoami"]) : { status: 1, stdout: "", stderr: "" };
  const whoamiOut = `${whoamiRes.stdout || ""}\n${whoamiRes.stderr || ""}`;
  const isWranglerAuthed = whoamiRes.status === 0 && !/not authenticated/i.test(whoamiOut);
  record(
    isWranglerAuthed,
    "Cloudflare Wrangler authenticated",
    isWranglerAuthed ? "logged in" : "not logged in",
    "npx wrangler login"
  );

  // 8. Browser (Chrome / Edge / Playwright)
  const browser = findBrowserOnSystem();
  record(
    Boolean(browser),
    "Browser (Chrome, Edge, or Playwright)",
    browser || "not found",
    "winget install Google.Chrome"
  );

  // 9. wrangler.db.jsonc D1 ID
  const dbConfigPath = path.join(REPO_ROOT, "wrangler.db.jsonc");
  let d1Ready = false;
  let d1Detail = "wrangler.db.jsonc not found";
  if (fs.existsSync(dbConfigPath)) {
    const raw = fs.readFileSync(dbConfigPath, "utf8");
    if (raw.includes("REPLACE_WITH_YOUR_D1_DATABASE_ID")) {
      d1Detail = "placeholder database_id";
    } else if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(raw)) {
      d1Ready = true;
      d1Detail = "configured";
    } else {
      d1Detail = "database_id not found";
    }
  }
  record(
    d1Ready,
    "Shared D1 database (wrangler.db.jsonc)",
    d1Detail,
    "node scripts/setup-d1.mjs"
  );

  console.log("\n=== Gemini Cloud Starter — Environment Check ===\n");
  for (const r of results) {
    const icon = r.ok ? "[OK]  " : "[MISS]";
    console.log(`${icon} ${r.label}: ${r.detail}`);
    if (!r.ok && r.fix) {
      console.log(`       Fix: ${r.fix}`);
    }
  }
  console.log("");

  if (allOk) {
    console.log("All checks passed! You are ready to scaffold and deploy apps.");
    process.exit(0);
  } else {
    console.log("Some items need attention. Run the suggested commands above, then re-run `npm run doctor`.");
    process.exit(1);
  }
}

main();
