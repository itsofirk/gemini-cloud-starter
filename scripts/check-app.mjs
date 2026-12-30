#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const IS_WIN = process.platform === "win32";

function checkHtmlInlineScripts(htmlPath) {
  const html = fs.readFileSync(htmlPath, "utf8");
  const scriptRegex = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi;
  let scriptCount = 0;
  let match;
  while ((match = scriptRegex.exec(html)) !== null) {
    const attrs = match[1] || "";
    const typeMatch = attrs.match(/\btype\s*=\s*["']([^"']+)["']/i);
    const type = (typeMatch?.[1] || "").toLowerCase();
    if (type && type !== "text/javascript" && type !== "application/javascript" && type !== "module") {
      continue;
    }
    scriptCount++;
    const code = match[2];
    if (type === "module") {
      execFileSync(process.execPath, ["--input-type=module", "--check"], {
        input: code,
        stdio: ["pipe", "inherit", "inherit"],
      });
    } else {
      new vm.Script(code, { filename: `${htmlPath}#script-${scriptCount}` });
    }
  }
  return scriptCount;
}

function validateApp(slug) {
  const appDir = path.join(REPO_ROOT, "apps", slug);
  const configPath = path.join(appDir, "wrangler.jsonc");
  const htmlPath = path.join(appDir, "public", "index.html");

  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing wrangler.jsonc for "${slug}": ${configPath}`);
  }
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`Missing public/index.html for "${slug}": ${htmlPath}`);
  }

  const scriptsChecked = checkHtmlInlineScripts(htmlPath);
  execFileSync("npx", ["wrangler", "deploy", "--dry-run", "-c", configPath], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    shell: IS_WIN,
  });
  console.log(`[check-app] OK: ${slug} (${scriptsChecked} inline scripts + wrangler dry-run passed).`);
}

function main() {
  const targetSlug = process.argv[2];
  if (targetSlug) {
    validateApp(targetSlug);
    return;
  }

  const appsRoot = path.join(REPO_ROOT, "apps");
  if (!fs.existsSync(appsRoot)) {
    console.log("[check-app] No apps scaffolded yet.");
    return;
  }

  const slugs = fs
    .readdirSync(appsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(appsRoot, d.name, "wrangler.jsonc")))
    .map((d) => d.name);

  if (slugs.length === 0) {
    console.log("[check-app] 0 apps under apps/.");
    return;
  }

  for (const slug of slugs) {
    validateApp(slug);
  }
}

main();
