---
name: browser-cdp-automation
description: "Isolated Chrome/Edge DevTools Protocol automation via browser.* without touching personal tabs. Use when: inspecting live DOM, filling forms, clicking elements, evaluating JS, or capturing screenshots in a browser via CDP. Do NOT use when: automating native Windows desktop apps (use pulse-x-desktop-hud) or doing static HTTP requests (use web.httpGet)."
---

# Browser CDP Automation

## Trigger & Scope

Use this skill for headless or isolated Chrome/Edge CDP workflows through `src/plus/cdp-bridge.mjs` (`browser.*` inside `execute`). Loopback-only (`127.0.0.1`).

## Fast Workflow

1. Check existing endpoints: `await browser.status()` (default port `9222`).
2. Launch isolated profile when needed: `await browser.launch({ browser: "chrome", mode: "isolated", url: "https://example.com" })`.
3. Inspect and interact:
   - `await browser.targets()`
   - `await browser.open({ url, new_tab: true })`
   - `await browser.dom({ selector, max_chars: 4000 })`
   - `await browser.click({ selector })` or `{ text: "..." }`
   - `await browser.fill({ selector, value, press_enter: false })`
   - `await browser.eval({ expr })`
   - `await browser.screenshot({ full_page: false })` (returns `_mcp_images`)
4. Clean up isolated session: `await browser.closeTab(targetId)` and `await browser.stop({ port })`.

## Guardrails & Verification

- Never close, kill, or alter the user's personal Chrome/Edge windows or tabs.
- Always run tests and ad-hoc checks against an isolated `profile_dir` and close tabs/processes in `finally`.
- Never bypass CAPTCHAs, anti-bot gates, or authentication prompts; stop and ask the user to complete them directly.
