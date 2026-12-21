---
name: zulvako-gemini-app
description: Companion runtime guide for operating Zulvako by Saniko remotely from Gemini App (iPhone and Web) via Streamable HTTP + OAuth 2.1 and Cloudflare Code Mode (search + execute).
---

# Zulvako Remote Companion (Gemini App)

Operate **Zulvako** (by **Saniko**) over Streamable HTTP + OAuth 2.1 using Cloudflare Code Mode (`search` and `execute`).

## Core Rules

1. **Discover before calling unfamiliar actions:** Use `search({ query, include_dts: true, max_chars: 3500 })` to inspect exact `.d.ts` signatures across all 9 Mega-Domains (`Workspace`, `Terminal`, `System`, `Web`, `Code`, `Blender`, `Video`, `RobloxStudio`, `Guide`).
2. **Batch work inside `execute`:** Chain multiple steps with `Promise.all`, `batch()`, or `mapLimit()` to minimize round trips over mobile connections.
3. **Structured perception when images are unavailable:** If the remote client omits image blocks, use `desktop.understand({ max_elements: 40, since_last: true })`, `desktop.ocr({})`, or `desktop.captureScreen({ annotated: true, format: "jpeg", max_width: 960 })` and read `elements[]` coordinates directly.
4. **Respect remote safety policies:** Default remote policy is `ZULVAKO_REMOTE_POLICY=balanced`. Destructive commands or `paste_prompt` toward terminals require explicit confirmation. Never attempt to access loopback-only `/ui` or `/admin/*` remotely.
5. **Honest reporting:** Inspect `ok`, `executed`, and `error` fields in every response. Never claim an action succeeded unless verified.
