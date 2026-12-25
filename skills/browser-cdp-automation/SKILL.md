---
name: browser-cdp-automation
description: "Isolated Chrome/Edge DevTools Protocol automation via Sakiro browser.* without touching personal tabs. Use when: inspecting live DOM, filling forms, clicking elements, evaluating JS, or capturing screenshots in a browser via CDP. Do NOT use when: automating native Windows desktop apps (use shunx-desktop-hud) or doing static HTTP requests (use web.httpGet)."
---

# Browser CDP Automation

## Stage 1: Trigger, Scope & Isolation Contract

Use this skill for headless or isolated Chrome/Edge CDP workflows through `src/plus/cdp-bridge.mjs` (`browser.*` inside Sakiro `execute`). Loopback-only (`127.0.0.1`).

- Never close, kill, or alter the user's personal Chrome/Edge windows or tabs.

## Stage 2: Fast CDP Workflow

1. Check existing endpoints: `await browser.status()` (default port `9222`).
2. Launch an isolated profile when needed: `await browser.launch({ browser: "chrome", mode: "isolated", url: "https://example.com" })`.
3. Inspect and interact:
   - `await browser.targets()`
   - `await browser.open({ url, new_tab: true })`
   - `await browser.dom({ selector, max_chars: 4000 })`
   - `await browser.click({ selector })` or `{ text: "..." }`
   - `await browser.fill({ selector, value, press_enter: false })`
   - `await browser.eval({ expr })`
   - `await browser.screenshot({ full_page: false })` (returns `_mcp_images`)
4. Always clean up in `finally`: `await browser.closeTab(targetId)` and `await browser.stop({ port })`.

## Stage 3: Guardrails & Verification

- Run all tests and ad-hoc checks against an isolated `profile_dir`.
- Never bypass CAPTCHAs, anti-bot gates, or authentication prompts; stop and ask the user to complete them directly.
- Verify DOM state or screenshot after every state-changing click/fill.

## Autoactualización de Skill

Al completar tareas relevantes en este dominio, actualiza este skill en estilo **ADD-first** (agrega hechos verificados, selectores/ops nuevas y la fecha `YYYY-MM-DD`; evita borrar reglas activas sin reemplazo confirmado).
