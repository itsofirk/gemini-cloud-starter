---
name: load-gemini-web
description: >-
  Extract and load a complete gemini.google.com or share.gemini.google web
  conversation into clean Markdown context (.agy-context/<chat_id>.md). Use
  whenever the user shares a https://gemini.google.com/app/...,
  gemini.google.com/share/..., or https://share.gemini.google/... URL or asks
  to load, import, continue, or reference a web Gemini conversation.
---

# Load Gemini Web Conversation

Use this workflow to extract an entire `gemini.google.com` conversation (including any exported Gemini Canvas artifacts) into local Markdown and load the thread into context.

## Procedure

1. **Extract the Conversation Thread**
   Run the bundled persistent-session extractor from the `deploy-gemini-app` skill directory against the user's `gemini.google.com` URL so the output lands in `.agy-context/<chat_id>.md`:

   ```bash
   node "<skillDir>/../deploy-gemini-app/scripts/fetch-gemini-chat.mjs" "<CHAT_URL>"
   ```

   > **Execution Note:** Because this script launches Chrome and connects to `https://gemini.google.com` over the network, run it with `BypassSandbox: true`.

2. **Handle Missing or Expired Google Session**
   If the script exits with code `2` or reports that authentication is required, do not loop or attempt automated sign-in. Ask the user to run the one-time interactive login command in their terminal:

   ```bash
   node "<skillDir>/../deploy-gemini-app/scripts/fetch-gemini-chat.mjs" --login
   ```

3. **Read the Full Extracted Transcript into Context**
   On success, the script prints the written path (`.agy-context/<chat_id>.md`).
   - Read the generated `.agy-context/<chat_id>.md` file completely into context using `read_file` (continuing in sequential line ranges if it exceeds one window).
   - Note any companion Canvas files under `.agy-context/<chat_id>-artifacts/` listed in `canvas_artifacts`.

4. **Summarize & Await Instructions**
   Reply concisely with:
   - **Conversation Title**
   - **Total Turn Count**
   - **Where the Thread Left Off:** A 3-bullet summary of the latest state.

   Then pause and await the user's next instruction.
