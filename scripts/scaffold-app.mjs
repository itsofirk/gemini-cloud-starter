#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const IS_WIN = process.platform === "win32";
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function parseArgs(argv) {
  const out = {
    slug: "",
    title: "",
    sourceUrl: "",
    input: "",
    overwrite: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--slug") out.slug = argv[++i] || "";
    else if (a === "--title") out.title = argv[++i] || "";
    else if (a === "--source-url") out.sourceUrl = argv[++i] || "";
    else if (a === "--input") out.input = argv[++i] || "";
    else if (a === "--overwrite") out.overwrite = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(out.slug)) {
    throw new Error(`Invalid Worker slug "${out.slug}" (must be lowercase alphanumeric/hyphens, <=63 chars).`);
  }
  if (!out.input || !fs.existsSync(out.input)) {
    throw new Error(`Input file not found: ${out.input}`);
  }
  return out;
}

function getSharedD1Id() {
  const dbConfigPath = path.join(REPO_ROOT, "wrangler.db.jsonc");
  if (!fs.existsSync(dbConfigPath)) {
    throw new Error("Missing wrangler.db.jsonc. Run `node scripts/setup-d1.mjs` first.");
  }
  const raw = fs.readFileSync(dbConfigPath, "utf8");
  if (raw.includes("REPLACE_WITH_YOUR_D1_DATABASE_ID")) {
    throw new Error("D1 database is not configured yet. Run `node scripts/setup-d1.mjs` first.");
  }
  const m = raw.match(/"database_id"\s*:\s*"([^"]+)"/);
  if (!m || !UUID_RE.test(m[1])) {
    throw new Error("Valid database_id not found in wrangler.db.jsonc. Run `node scripts/setup-d1.mjs` first.");
  }
  return m[1];
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function detectBareImports(jsxSource) {
  const pkgs = new Set(["react", "react-dom"]);
  const importRe = /\bfrom\s+["']([^."'/][^"']*)["']/g;
  let m;
  while ((m = importRe.exec(jsxSource)) !== null) {
    const spec = m[1];
    const pkgName = spec.startsWith("@")
      ? spec.split("/").slice(0, 2).join("/")
      : spec.split("/")[0];
    pkgs.add(pkgName);
  }
  return [...pkgs];
}

function bundleJsxApp(inputPath, appDir, title) {
  const ext = path.extname(inputPath).toLowerCase() || ".jsx";
  const srcDir = path.join(appDir, "src");
  const pubDir = path.join(appDir, "public");
  fs.mkdirSync(srcDir, { recursive: true });
  fs.mkdirSync(pubDir, { recursive: true });

  const sourceCode = fs.readFileSync(inputPath, "utf8");
  const compFile = path.join(srcDir, `App${ext}`);
  fs.writeFileSync(compFile, sourceCode, "utf8");

  const entryFile = path.join(srcDir, `main${ext}`);
  fs.writeFileSync(
    entryFile,
    `import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App${ext}";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`,
    "utf8"
  );

  const needed = detectBareImports(sourceCode).filter(
    (pkg) => !fs.existsSync(path.join(REPO_ROOT, "node_modules", pkg))
  );
  if (needed.length > 0) {
    console.error(`[scaffold-app] Installing JSX dependencies: ${needed.join(", ")}...`);
    execFileSync("npm", ["install", "--no-save", ...needed], {
      cwd: REPO_ROOT,
      stdio: "inherit",
      shell: IS_WIN,
    });
  }

  const esbuildBin = path.join(
    REPO_ROOT,
    "node_modules",
    ".bin",
    IS_WIN ? "esbuild.cmd" : "esbuild"
  );
  execFileSync(
    esbuildBin,
    [
      entryFile,
      "--bundle",
      "--minify",
      "--format=esm",
      "--jsx=automatic",
      `--outfile=${path.join(pubDir, "app.bundle.js")}`,
    ],
    { cwd: REPO_ROOT, stdio: "inherit", shell: IS_WIN }
  );

  const isRtl = /[\u0590-\u05FF]/.test(sourceCode);
  const html = `<!DOCTYPE html>
<html lang="${isRtl ? "he" : "en"}"${isRtl ? ' dir="rtl"' : ""}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${title || "Gemini App"}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;600;700;800&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="/app.bundle.js"></script>
</body>
</html>
`;
  fs.writeFileSync(path.join(pubDir, "index.html"), html, "utf8");
}

function updateRootCatalog({ slug, title, sourceUrl }) {
  const readmePath = path.join(REPO_ROOT, "README.md");
  if (!fs.existsSync(readmePath)) return;
  const raw = fs.readFileSync(readmePath, "utf8");
  const startTag = "<!-- APPS_TABLE_START -->";
  const endTag = "<!-- APPS_TABLE_END -->";
  const sIdx = raw.indexOf(startTag);
  const eIdx = raw.indexOf(endTag);
  if (sIdx === -1 || eIdx === -1 || eIdx <= sIdx) return;

  const block = raw.slice(sIdx + startTag.length, eIdx).trim();
  const lines = block.split(/\r?\n/);
  const header = lines.slice(0, 2);
  const rows = lines.slice(2).filter((l) => l.trim().startsWith("|"));

  const safeTitle = (title || slug).replace(/\|/g, "\\|");
  const srcCell = sourceUrl ? `[Gemini Chat](${sourceUrl})` : "—";
  const newRow = `| ${safeTitle} | \`${slug}\` | \`d1-auth\` | ${srcCell} |`;

  const filtered = rows.filter((r) => !r.includes(`\`${slug}\``));
  filtered.push(newRow);

  const updatedBlock = `${startTag}\n${[...header, ...filtered].join("\n")}\n${endTag}`;
  const updated = raw.slice(0, sIdx) + updatedBlock + raw.slice(eIdx + endTag.length);
  fs.writeFileSync(readmePath, updated, "utf8");
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const databaseId = getSharedD1Id();

  const appDir = path.join(REPO_ROOT, "apps", args.slug);
  if (fs.existsSync(appDir) && !args.overwrite) {
    throw new Error(`App directory already exists: ${appDir} (pass --overwrite to update).`);
  }

  const pubDir = path.join(appDir, "public");
  fs.mkdirSync(pubDir, { recursive: true });

  const title = args.title || args.slug;
  const ext = path.extname(args.input).toLowerCase();
  if (ext === ".jsx" || ext === ".tsx") {
    bundleJsxApp(args.input, appDir, title);
  } else {
    fs.copyFileSync(args.input, path.join(pubDir, "index.html"));
  }

  const wranglerConfig = {
    $schema: "../../node_modules/wrangler/config-schema.json",
    name: args.slug,
    main: "../../shared/worker-d1.js",
    compatibility_date: todayIsoDate(),
    workers_dev: true,
    vars: {
      APP_SLUG: args.slug,
      APP_TITLE: title,
      REQUIRE_AUTH: "true",
    },
    assets: {
      directory: "./public",
      binding: "ASSETS",
      not_found_handling: "single-page-application",
      run_worker_first: true,
    },
    d1_databases: [
      {
        binding: "DB",
        database_name: "gemini-apps-db",
        database_id: databaseId,
      },
    ],
  };

  fs.writeFileSync(
    path.join(appDir, "wrangler.jsonc"),
    `${JSON.stringify(wranglerConfig, null, 2)}\n`,
    "utf8"
  );

  const readmeContent = `# ${title}

- **Slug:** \`${args.slug}\`
- **Mode:** \`d1-auth\` (PIN-protected + D1 storage)
${args.sourceUrl ? `- **Source:** [Gemini Chat](${args.sourceUrl})\n` : ""}
## Commands

\`\`\`bash
node scripts/check-app.mjs ${args.slug}
node scripts/set-pin.mjs ${args.slug}
npx wrangler deploy -c apps/${args.slug}/wrangler.jsonc
\`\`\`
`;
  fs.writeFileSync(path.join(appDir, "README.md"), readmeContent, "utf8");

  updateRootCatalog({ slug: args.slug, title, sourceUrl: args.sourceUrl });

  console.log(`[scaffold-app] Scaffolded apps/${args.slug}/ (d1-auth).`);
}

main();
