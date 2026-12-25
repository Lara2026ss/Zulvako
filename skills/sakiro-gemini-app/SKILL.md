---
name: sakiro-gemini-app
description: "Remote companion guide for operating Sakiro v2.0.0 (by Saniko) from Gemini App (iPhone and Web) via Streamable HTTP, OAuth 2.1 (15s refresh grace window, deterministic main/worker-1/worker-2 slots), and cloudflare 2-tool Code Mode (search + execute). Use when: running Sakiro remotely from Gemini App or mobile/web clients. Do NOT use when: refactoring Sakiro internals (use sakiro-core-dev) or automating native desktop layouts locally (use shunx-desktop-hud)."
---

# Sakiro Remote Companion (Gemini App)

## Stage 1: Trigger, Scope & Session Contract

Operate **Sakiro v2.0.0** (by **Saniko**) remotely over Streamable HTTP + OAuth 2.1 using `cloudflare` 2-tool Code Mode (`search` + `execute`, 90.1% reduction).

- **OAuth 2.1 resilience:** 15s refresh grace window prevents 15-min PIN churn during concurrent mobile/web retries.
- **AgentRegistry slots:** sessions map deterministically to `main`, `worker-1`, or `worker-2`.
- **Minimalist CLI:** host operators monitor tunnels and slots via the 7-line `sakiro remote` output.

## Stage 2: Remote Execution Workflow

1. **Discover before calling:** run `search({ query, include_dts: true, max_chars: 3500 })` to inspect exact `.d.ts` signatures across all 9 Mega-Domains (`Workspace`, `Terminal`, `System`, `Web`, `Code`, `Blender`, `Video`, `RobloxStudio`, `Guide`).
2. **Batch round trips inside `execute`:** chain independent calls with `Promise.all`, `batch()`, or `mapLimit()` to stay responsive over mobile networks.
3. **Zero-pixel perception fallback:** when image blocks are unavailable on remote clients, call `desktop.understand({ interactive_only: true, max_elements: 40, since_last: true })` (or `shunx_see`), `desktop.ocr({})`, or annotated `desktop.captureScreen({ annotated: true, format: "jpeg", max_width: 960 })` and act on versioned refs `@s<snapId>:e<n>`.
4. **Compact HUD reflection:** Gemini App activity drives `GeminiHudController` (`"Trabajando..."`, zero trailing `:`) inside `SakiroShunX.exe` without cluttering the screen.

## Stage 3: Guardrails & Honest Reporting

- Respect the default `balanced` remote policy. Stop and ask for confirmation on `REMOTE_POLICY_BLOCKED`, `requires_user_confirmation`, or `503 remote_paused`.
- Never attempt to reach loopback-only `/ui` or `/admin/*` endpoints remotely.
- Always check `ok`, `executed`, and `error` fields in responses; never claim an action succeeded without verified output.

## Autoactualización de Skill

Al completar tareas relevantes en este dominio, actualiza este skill en estilo **ADD-first** (agrega hechos verificados, patrones remotos nuevos y la fecha `YYYY-MM-DD`; evita borrar reglas activas sin reemplazo confirmado).
