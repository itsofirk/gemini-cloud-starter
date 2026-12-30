#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const FETCHER_PATH = fileURLToPath(new URL("./fetch-gemini-chat.mjs", import.meta.url));
const DEPLOYABLE_EXTS = new Set([".html", ".htm", ".jsx", ".tsx"]);

function parseArgs(argv) {
  const out = { url: "", workDir: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--work-dir") out.workDir = argv[++i] || "";
    else if (!a.startsWith("-") && !out.url) out.url = a;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!out.url) {
    throw new Error("Usage: node extract-latest-app.mjs <GEMINI_URL> [--work-dir <dir>]");
  }
  return out;
}

function parseFrontmatter(markdown) {
  const fmMatch = markdown.match(/^---\n([\s\S]*?)\n---\n/);
  const meta = {
    title: "",
    sourceUrl: "",
    turnCount: 0,
    canvasArtifacts: [],
  };
  if (!fmMatch) return meta;
  const lines = fmMatch[1].split("\n");
  let inArtifacts = false;
  for (const line of lines) {
    if (/^canvas_artifacts:\s*$/.test(line)) {
      inArtifacts = true;
      continue;
    }
    if (inArtifacts) {
      const m = line.match(/^\s*-\s*"(.*)"\s*$/);
      if (m) {
        meta.canvasArtifacts.push(m[1].replace(/\\"/g, '"'));
        continue;
      }
      inArtifacts = false;
    }
    const kv = line.match(/^([a-z_]+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, rawVal] = kv;
    const val = rawVal.replace(/^"(.*)"$/, "$1").replace(/\\"/g, '"');
    if (key === "title") meta.title = val;
    else if (key === "source_url") meta.sourceUrl = val;
    else if (key === "turn_count") meta.turnCount = Number(val) || 0;
  }
  return meta;
}

function isRunnableHtmlApp(code) {
  if (code.length < 350) return false;
  return /<!doctype\s+html/i.test(code) || (/<html[\s>]/i.test(code) && /<body[\s>]/i.test(code));
}

function isRunnableJsxApp(code) {
  if (code.length < 350) return false;
  return /\bexport\s+default\b/.test(code) && /<[A-Za-z][^>]*>/.test(code);
}

function extractFallbackAppFromMarkdown(markdown, workDir) {
  const parts = markdown.split(/\n## Gemini\n/);
  for (let t = parts.length - 1; t >= 1; t--) {
    const turnSection = parts[t].split(/\n---\n\n## User\n/)[0];
    const fenceRe = /(`{3,})([a-zA-Z0-9_+#.-]*)\n([\s\S]*?)\n\1/g;
    const blocks = [];
    let m;
    while ((m = fenceRe.exec(turnSection)) !== null) {
      blocks.push({ lang: (m[2] || "").toLowerCase(), code: m[3] });
    }
    for (let b = blocks.length - 1; b >= 0; b--) {
      const { lang, code } = blocks[b];
      if ((lang === "html" || lang === "") && isRunnableHtmlApp(code)) {
        const saved = path.join(workDir, "extracted-app.html");
        fs.writeFileSync(saved, code, "utf8");
        return { path: saved, filename: "extracted-app.html", source: "markdown-code-block" };
      }
      if ((lang === "jsx" || lang === "tsx" || lang === "javascript" || lang === "typescript") && isRunnableJsxApp(code)) {
        const ext = lang === "tsx" || lang === "typescript" ? ".tsx" : ".jsx";
        const filename = `App${ext}`;
        const saved = path.join(workDir, filename);
        fs.writeFileSync(saved, code, "utf8");
        return { path: saved, filename, source: "markdown-code-block" };
      }
    }
  }
  return null;
}

function deriveAppTitle(code, fallbackTitle) {
  const titleMatch = code.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) {
    const cleaned = titleMatch[1].replace(/\s+/g, " ").trim();
    if (cleaned && !/^document$/i.test(cleaned)) {
      return cleaned;
    }
  }
  return fallbackTitle || "Gemini App";
}

function suggestSlug(filename, title, chatId) {
  const baseName = path.basename(filename || "", path.extname(filename || ""));
  const genericNames = new Set(["index", "app", "extracted-app", "artifact-1", "main"]);
  const candidates = [];
  if (baseName && !genericNames.has(baseName.toLowerCase())) {
    candidates.push(baseName);
  }
  if (title) {
    candidates.push(title);
  }
  for (const cand of candidates) {
    const slug = cand
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .replace(/-{2,}/g, "-")
      .slice(0, 48)
      .replace(/-+$/g, "");
    if (slug.length >= 3 && /[a-z]/.test(slug)) {
      return slug;
    }
  }
  return `gapp-${String(chatId || Date.now()).slice(0, 8).toLowerCase()}`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const workDir = args.workDir
    ? path.resolve(args.workDir)
    : fs.mkdtempSync(path.join(os.tmpdir(), "gemini-app-extract-"));
  fs.mkdirSync(workDir, { recursive: true });

  const transcriptPath = path.join(workDir, "conversation.md");
  const proc = spawnSync(process.execPath, [FETCHER_PATH, args.url, "--out", transcriptPath], {
    cwd: workDir,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });

  if (proc.status === 2) {
    console.error(proc.stderr || "Google authentication required.");
    process.exit(2);
  }
  if (proc.status !== 0) {
    console.error(proc.stderr || `fetch-gemini-chat failed with code ${proc.status}`);
    process.exit(proc.status || 1);
  }

  const markdown = fs.readFileSync(transcriptPath, "utf8");
  const meta = parseFrontmatter(markdown);

  let picked = null;
  for (let i = meta.canvasArtifacts.length - 1; i >= 0; i--) {
    const relOrAbs = meta.canvasArtifacts[i];
    const resolved = path.isAbsolute(relOrAbs) ? relOrAbs : path.resolve(workDir, relOrAbs);
    if (!fs.existsSync(resolved)) continue;
    const ext = path.extname(resolved).toLowerCase();
    const content = fs.readFileSync(resolved, "utf8");
    if (DEPLOYABLE_EXTS.has(ext)) {
      if ((ext === ".html" || ext === ".htm") && isRunnableHtmlApp(content)) {
        picked = { path: resolved, filename: path.basename(resolved), source: "canvas-artifact" };
        break;
      }
      if ((ext === ".jsx" || ext === ".tsx") && isRunnableJsxApp(content)) {
        picked = { path: resolved, filename: path.basename(resolved), source: "canvas-artifact" };
        break;
      }
    } else if (isRunnableHtmlApp(content)) {
      const renamed = path.join(workDir, `${path.basename(resolved, ext)}.html`);
      fs.copyFileSync(resolved, renamed);
      picked = { path: renamed, filename: path.basename(renamed), source: "canvas-artifact" };
      break;
    }
  }

  if (!picked) {
    picked = extractFallbackAppFromMarkdown(markdown, workDir);
  }

  if (!picked) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          hasApp: false,
          reason: "No deployable web app (Canvas HTML/JSX or standalone app code block) was found in this conversation.",
          conversationTitle: meta.title,
          turnCount: meta.turnCount,
          sourceUrl: args.url,
          workDir,
          transcriptPath,
        },
        null,
        2
      )
    );
    process.exit(3);
  }

  const code = fs.readFileSync(picked.path, "utf8");
  const ext = path.extname(picked.path).toLowerCase();
  const kind = ext === ".jsx" || ext === ".tsx" ? "jsx" : "html";
  const usesFirebase = /__firebase_config|firebase-firestore\.js|\bgetFirestore\s*\(/.test(code);
  const usesLocalStorage = /\blocalStorage\b/.test(code);
  const appTitle = deriveAppTitle(code, meta.title);
  const urlParts = args.url.split("/").filter(Boolean);
  const shortId = (urlParts[urlParts.length - 1] || "").split("?")[0];
  const suggestedSlug = suggestSlug(picked.filename, meta.title, shortId);

  console.log(
    JSON.stringify(
      {
        ok: true,
        hasApp: true,
        source: picked.source,
        artifactPath: picked.path,
        filename: picked.filename,
        kind,
        byteLength: Buffer.byteLength(code, "utf8"),
        lineCount: code.split("\n").length,
        usesFirebase,
        usesLocalStorage,
        recommendedMode: "d1-auth",
        appTitle,
        conversationTitle: meta.title,
        turnCount: meta.turnCount,
        sourceUrl: args.url,
        suggestedSlug,
        workDir,
        transcriptPath,
      },
      null,
      2
    )
  );
}

main();
