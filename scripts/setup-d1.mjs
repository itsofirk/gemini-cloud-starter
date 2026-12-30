#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const IS_WIN = process.platform === "win32";
const DB_NAME = "gemini-apps-db";
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function runWrangler(args, opts = {}) {
  return spawnSync("npx", ["wrangler", ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    shell: IS_WIN,
    ...opts,
  });
}

function findExistingDatabaseId() {
  const listRes = runWrangler(["d1", "list", "--json"]);
  if (listRes.status === 0 && listRes.stdout) {
    try {
      const parsed = JSON.parse(listRes.stdout);
      if (Array.isArray(parsed)) {
        const match = parsed.find((db) => db.name === DB_NAME);
        if (match?.uuid) return match.uuid;
        if (match?.database_id) return match.database_id;
      }
    } catch {
      // Fallback to regex below
    }
  }
  const textRes = runWrangler(["d1", "list"]);
  const combined = `${textRes.stdout || ""}\n${textRes.stderr || ""}`;
  for (const line of combined.split("\n")) {
    if (line.includes(DB_NAME)) {
      const m = line.match(UUID_RE);
      if (m) return m[0];
    }
  }
  return null;
}

function main() {
  const dbConfigPath = path.join(REPO_ROOT, "wrangler.db.jsonc");
  if (!fs.existsSync(dbConfigPath)) {
    throw new Error(`Missing ${dbConfigPath}.`);
  }

  console.log(`[setup-d1] Creating or locating D1 database "${DB_NAME}"...`);
  let databaseId = null;

  const createRes = runWrangler(["d1", "create", DB_NAME]);
  const createOut = `${createRes.stdout || ""}\n${createRes.stderr || ""}`;

  if (createRes.status === 0) {
    const m = createOut.match(UUID_RE);
    if (m) databaseId = m[0];
  } else if (/already exists/i.test(createOut)) {
    console.log(`[setup-d1] Database "${DB_NAME}" already exists. Looking up database_id...`);
    databaseId = findExistingDatabaseId();
  } else {
    console.error(createOut);
    throw new Error(`Failed to create D1 database "${DB_NAME}". Ensure you are logged in (npx wrangler login).`);
  }

  if (!databaseId) {
    databaseId = findExistingDatabaseId();
  }
  if (!databaseId) {
    throw new Error(`Could not determine database_id for "${DB_NAME}".`);
  }

  const raw = fs.readFileSync(dbConfigPath, "utf8");
  let updated;
  if (raw.includes("REPLACE_WITH_YOUR_D1_DATABASE_ID")) {
    updated = raw.replace("REPLACE_WITH_YOUR_D1_DATABASE_ID", databaseId);
  } else {
    updated = raw.replace(
      /("database_id"\s*:\s*")([^"]*)(")/,
      `$1${databaseId}$3`
    );
  }
  fs.writeFileSync(dbConfigPath, updated, "utf8");
  console.log(`[setup-d1] Updated wrangler.db.jsonc with database_id: ${databaseId}`);

  console.log(`[setup-d1] Applying D1 migrations to "${DB_NAME}"...`);
  execFileSync(
    "npx",
    ["wrangler", "d1", "migrations", "apply", DB_NAME, "--remote", "-y", "-c", "wrangler.db.jsonc"],
    { cwd: REPO_ROOT, stdio: "inherit", shell: IS_WIN }
  );

  console.log("[setup-d1] Done!");
}

main();
