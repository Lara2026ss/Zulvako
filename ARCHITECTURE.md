# Zulvako Architecture (by Saniko)

Zulvako is a multi-runtime Windows Model Context Protocol (MCP) server unifying Node.js ESM, a native .NET 10 desktop perception daemon (**Pulse X**), Chrome/Edge DevTools Protocol (CDP), Blender 5.x, Roblox Studio, and Remotion/FFmpeg behind a single **Cloudflare Code Mode** entrypoint.

---

## System Topology

```mermaid
flowchart TB
  subgraph Clients["MCP Clients"]
    AG["Google Antigravity / Claude / Cursor / VS Code (STDIO)"]
    GA["Gemini App iPhone & Web (Streamable HTTP + OAuth 2.1)"]
  end

  subgraph Core["Zulvako Node.js ESM Kernel (v1.1.0)"]
    SRV["server.mjs (createPlusServer / MCP Server)"]
    RGW["src/remote/remote-gateway.mjs (OAuth 2.1 + Loopback /ui)"]
    CM["Cloudflare Code Mode (search + execute + node:vm deliverInVm)"]
    KRN["PlusKernel + 9 Mega-Domains (617 actions) + JobManager + SessionStore"]
    GRD["guards.mjs (personal/strict) + remote-policy.mjs"]
  end

  subgraph Runtimes["Native & Studio Bridges (127.0.0.1 Loopback)"]
    PX["Pulse X (.NET 10: UIA, Windows.Media.Ocr, Sakura HUD STA)"]
    CDP["Chrome / Edge CDP Bridge"]
    BL["Blender 5.x Daemon"]
    RBX["Roblox Studio Bridge (16 subdomains)"]
    REM["Remotion 4 + FFmpeg + yt-dlp"]
  end

  AG --> SRV
  GA --> RGW --> SRV
  SRV --> CM --> KRN
  KRN --> GRD
  KRN --> PX
  KRN --> CDP
  KRN --> BL
  KRN --> RBX
  KRN --> REM
```

---

## Core Subsystems

### 1. Cloudflare Code Mode (`search` + `execute`)
- **Surface Reduction:** Instead of registering 617 flat tools in `tools/list`, Zulvako exposes `search` and `execute` by default (`ZULVAKO_TOOL_MODE=cloudflare`), reducing schema token overhead by **>90%**.
- **On-Demand `.d.ts` Generation:** `src/plus/dts-generator.mjs` generates compact TypeScript signatures directly from `src/plus/domain-specs.mjs`. Automated tests (`tests/dts-parity.test.mjs` and `scripts/audit-actions.mjs`) enforce **100% parity** across all 9 Mega-Domains and 617 actions.
- **VM Realm Isolation (`deliverInVm`):** Every object crossing from the host into `node:vm` (action results, `batch()`, `state.get()`, user plugins, errors) is sanitized and cloned into the VM realm. `_mcp_images` payloads are stripped from VM copies while preserved in MCP `ImageContent` responses even when `ok === false`.
- **Bounded Output & Concurrency:** `shapeOutput` enforces `max_output_chars` with explicit `{ truncated: true, omitted_chars }` metadata; `runBatchMode` supports bounded `concurrency`, `stopOnError`, and `AbortSignal`.

### 2. PlusKernel & 9 Mega-Domains
- `Workspace` (59), `Terminal` (28), `System` (27), `Web` (21), `Code` (5), `Blender` (135), `Video` (75), `RobloxStudio` (258), and `Guide` (9).
- **Pre-Warmed PowerShell & JobManager:** Persistent UTF-8 PowerShell pool delivers ~25–80 ms command latency; `JobManager` maintains a bounded 200-line log ring buffer and terminates Windows process trees (`taskkill /T /F`) cleanly on cancellation or shutdown.

### 3. Remote Gateway (`src/remote/`)
- Implements MCP Streamable HTTP over HTTPS tunnels (`tailscale`, `cloudflared`, `ngrok`, or custom reverse proxy) with OAuth 2.1 + PKCE `S256` and RFC 9728 Protected Resource Metadata.
- Local control plane (`/ui` Sakura dashboard and `/admin/*`) is strictly bound to `127.0.0.1` and rejects forwarded/proxy headers with HTTP `403`.

### 4. Pulse X (.NET 10 Native Daemon)
- Located in `services/pulse-x-service/ZulvakoPulseX.csproj`.
- Provides UI Automation (UIA) semantic tree capture, `Windows.Media.Ocr`, background window actuation, and the Sakura HUD overlay.
- Enforces dedicated STA thread marshaling, UIA connect/transaction timeouts (`2000 ms` / `5000 ms`), reverse-order `Marshal.FinalReleaseComObject` COM cleanup in `finally`, and `try/finally` `ReleaseHdc` around `PrintWindow`.

---

## Key Architectural Invariants

1. **Zero Hidden Failures:** Critical sub-operation failures never return `ok: true`.
2. **100% `.d.ts` Parity:** `node scripts/audit-actions.mjs` must pass with `0` issues.
3. **Loopback-Only Control Planes:** `/ui`, `/admin/*`, CDP bridge, and Pulse X `LocalAuthServer.cs` reject non-loopback origins and forwarding headers with HTTP `403`.
4. **Deterministic Teardown:** Every `setTimeout` / `setInterval` calls `.unref?.()` and clears in `finally`; `npm test` passes 100% **without** `--test-force-exit`.
