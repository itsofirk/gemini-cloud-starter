#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const SKILLS = ["deploy-gemini-app", "load-gemini-web"];

function main() {
  const targetBase = path.join(os.homedir(), ".gemini", "config", "skills");
  fs.mkdirSync(targetBase, { recursive: true });

  for (const name of SKILLS) {
    const src = path.join(REPO_ROOT, "skill", name);
    const dest = path.join(targetBase, name);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing skill source directory: ${src}`);
    }
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(src, dest, { recursive: true, force: true });
    console.log(`[install-skill] Installed ${name} -> ${dest}`);
  }
}

main();
