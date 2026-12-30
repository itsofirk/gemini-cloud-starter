#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const IS_WIN = process.platform === "win32";

function copyToClipboard(text) {
  if (IS_WIN) {
    const res = spawnSync("clip", [], { input: text, encoding: "utf8" });
    if (res.status !== 0) {
      throw new Error("Failed to copy PIN to Windows clipboard via clip.");
    }
    return;
  }
  if (process.platform === "darwin") {
    const res = spawnSync("pbcopy", [], { input: text, encoding: "utf8" });
    if (res.status !== 0) {
      throw new Error("Failed to copy PIN to macOS clipboard via pbcopy.");
    }
    return;
  }
  throw new Error(`Unsupported platform for clipboard copy: ${process.platform}`);
}

function putSecret(configPath, secretName, secretValue) {
  const res = spawnSync(
    "npx",
    ["wrangler", "secret", "put", secretName, "-c", configPath],
    {
      cwd: REPO_ROOT,
      input: secretValue,
      encoding: "utf8",
      shell: IS_WIN,
      stdio: ["pipe", "pipe", "pipe"],
    }
  );
  if (res.status !== 0) {
    throw new Error(`Failed to upload ${secretName} via wrangler secret put.`);
  }
}

function main() {
  const slug = process.argv[2];
  if (!slug || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) {
    throw new Error("Usage: node scripts/set-pin.mjs <slug>");
  }

  const configPath = path.join(REPO_ROOT, "apps", slug, "wrangler.jsonc");
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing ${configPath}. Scaffold the app first.`);
  }

  const pin = String(crypto.randomInt(0, 100000000)).padStart(8, "0");
  const sessionSecret = crypto.randomBytes(32).toString("hex");

  copyToClipboard(pin);
  putSecret(configPath, "APP_PASSCODE", pin);
  putSecret(configPath, "SESSION_SECRET", sessionSecret);

  console.log(`PIN copied to clipboard and secrets uploaded for ${slug}.`);
}

main();
