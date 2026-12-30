#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

function getProfileDir() {
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || os.homedir(), "gemini-web-fetcher", "chrome-profile");
  }
  return path.join(os.homedir(), ".local", "share", "gemini-web-fetcher", "chrome-profile");
}

function parseArgs(argv) {
  const out = { url: "", outFile: "", login: false, headed: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--login") out.login = true;
    else if (a === "--headed") out.headed = true;
    else if (a === "--out") out.outFile = argv[++i] || "";
    else if (!a.startsWith("-") && !out.url) out.url = a;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return out;
}

function extractChatId(url) {
  const clean = url.split("?")[0].replace(/\/+$/, "");
  const parts = clean.split("/").filter(Boolean);
  return parts[parts.length - 1] || `chat-${Date.now()}`;
}

async function runLogin(profileDir) {
  fs.mkdirSync(profileDir, { recursive: true });
  console.log("Opening Chrome for Google sign-in...");
  console.log("Sign in to your Google account on gemini.google.com, then close the browser window.");
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    viewport: { width: 1280, height: 860 },
  });
  const page = context.pages()[0] || (await context.newPage());
  await page.goto("https://gemini.google.com/app", { waitUntil: "domcontentloaded" });
  await new Promise((resolve) => context.on("close", resolve));
  console.log("Sign-in session saved.");
}

async function extractConversation(url, outFile, headed) {
  const profileDir = getProfileDir();
  fs.mkdirSync(profileDir, { recursive: true });

  const context = await chromium.launchPersistentContext(profileDir, {
    headless: !headed,
    viewport: { width: 1280, height: 900 },
  });

  try {
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(3500);

    const currentUrl = page.url();
    const isLoginGate =
      currentUrl.includes("accounts.google.com") ||
      (await page.locator('a[href*="accounts.google.com/ServiceLogin"]').count()) > 0;

    if (isLoginGate && url.includes("gemini.google.com/app")) {
      console.error("Google sign-in required. Run with --login first.");
      process.exit(2);
    }

    // Wait briefly for conversation turns to render
    await page
      .waitForSelector("user-query, model-response, .conversation-container, main", { timeout: 15000 })
      .catch(() => {});
    await page.waitForTimeout(1500);

    const data = await page.evaluate(() => {
      const title = (document.title || "Gemini Conversation").replace(/\s*-\s*Google Gemini\s*$/i, "").trim();
      const turns = [];

      const userEls = Array.from(document.querySelectorAll("user-query, [data-test-id='user-query']"));
      const modelEls = Array.from(document.querySelectorAll("model-response, [data-test-id='model-response']"));
      const count = Math.max(userEls.length, modelEls.length);

      for (let i = 0; i < count; i++) {
        if (userEls[i]) {
          turns.push({ role: "User", text: (userEls[i].innerText || "").trim() });
        }
        if (modelEls[i]) {
          const el = modelEls[i];
          const codeBlocks = Array.from(el.querySelectorAll("pre code")).map((c) => {
            const cls = c.className || "";
            const langMatch = cls.match(/language-([a-zA-Z0-9_+#.-]+)/);
            return {
              lang: langMatch ? langMatch[1] : "",
              code: c.textContent || "",
            };
          });
          turns.push({
            role: "Gemini",
            text: (el.innerText || "").trim(),
            codeBlocks,
          });
        }
      }

      if (turns.length === 0) {
        const mainText = (document.querySelector("main")?.innerText || document.body?.innerText || "").trim();
        if (mainText) {
          turns.push({ role: "Gemini", text: mainText, codeBlocks: [] });
        }
      }

      return { title, turns };
    });

    const chatId = extractChatId(url);
    const targetPath = outFile
      ? path.resolve(outFile)
      : path.resolve(process.cwd(), ".agy-context", `${chatId}.md`);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });

    const artifactsDir = path.join(path.dirname(targetPath), `${path.basename(targetPath, ".md")}-artifacts`);
    const canvasArtifacts = [];
    let artifactIndex = 0;

    const mdLines = [];
    for (const turn of data.turns) {
      if (turn.role === "User") {
        mdLines.push("## User", "", turn.text, "", "---", "");
      } else {
        mdLines.push("## Gemini", "", turn.text, "");
        if (Array.isArray(turn.codeBlocks) && turn.codeBlocks.length > 0) {
          for (const blk of turn.codeBlocks) {
            const code = blk.code || "";
            const lang = (blk.lang || "").toLowerCase();
            if (
              code.length >= 350 &&
              (/<!doctype\s+html/i.test(code) ||
                (/<html[\s>]/i.test(code) && /<body[\s>]/i.test(code)) ||
                (/\bexport\s+default\b/.test(code) && /<[A-Za-z][^>]*>/.test(code)))
            ) {
              artifactIndex += 1;
              const ext = lang === "tsx" ? ".tsx" : lang === "jsx" ? ".jsx" : ".html";
              fs.mkdirSync(artifactsDir, { recursive: true });
              const artPath = path.join(artifactsDir, `artifact-${artifactIndex}${ext}`);
              fs.writeFileSync(artPath, code, "utf8");
              canvasArtifacts.push(path.relative(path.dirname(targetPath), artPath));
            }
            mdLines.push(`\`\`\`${lang}`, code, "```", "");
          }
        }
        mdLines.push("---", "");
      }
    }

    const frontmatter = [
      "---",
      `title: "${data.title.replace(/"/g, '\\"')}"`,
      `source_url: "${url.replace(/"/g, '\\"')}"`,
      `turn_count: ${data.turns.length}`,
      "canvas_artifacts:",
      ...canvasArtifacts.map((a) => `  - "${a.replace(/\\/g, "/").replace(/"/g, '\\"')}"`),
      "---",
      "",
    ].join("\n");

    fs.writeFileSync(targetPath, frontmatter + mdLines.join("\n"), "utf8");
    console.log(targetPath);
  } finally {
    await context.close();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const profileDir = getProfileDir();

  if (args.login) {
    await runLogin(profileDir);
    return;
  }

  if (!args.url) {
    console.error("Usage: node fetch-gemini-chat.mjs <GEMINI_URL> [--out <path>] [--headed] | --login");
    process.exit(1);
  }

  await extractConversation(args.url, args.outFile, args.headed);
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
