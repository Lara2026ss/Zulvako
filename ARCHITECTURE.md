# Zulvako Architecture (by Saniko)

Zulvako is a multi-runtime Windows Model Context Protocol (MCP) server unifying Node.js ESM, a native .NET 10 desktop perception daemon (**Pulse X**), Chrome/Edge DevTools Protocol (CDP), Blender 5.x, Roblox Studio, and Remotion/FFmpeg behind a single **Cloudflare Code Mode** entrypoint.

```mermaid
flowchart TB
  subgraph Clients["MCP Clients"]
    AG["Google Antigravity / Claude / Cursor / VS Code (STDIO)"]
    GA["Gemini App iPhone & Web (Streamable HTTP + OAuth 2.1)"]
  end

  subgraph Core["Zulvako Node.js ESM Kernel"]
    SRV["server.mjs (createZulvakoMcpServer)"]
    RGW["src/remote/remote-gateway.mjs (OAuth 2.1 + Loopback /ui)"]
    CM["Cloudflare Code Mode (search + execute + node:vm deliverInVm)"]
    KRN["PlusKernel + 9 Mega-Domains + JobManager + SessionStore"]
    GRD["guards.mjs (personal/strict) + remote-policy.mjs"]
  end

  subgraph Runtimes["Native & Studio Bridges (127.0.0.1 Loopback)"]
    PX["Pulse X (.NET 10: UIA, Windows.Media.Ocr, Sakura HUD STA)"]
    CDP["Chrome / Edge CDP Bridge"]
    BL["Blender 5.x Daemon"]
    RBX["Roblox Studio Bridge"]
    REM["Remotion React 19 + FFmpeg"]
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

## Key Architectural Invariants

1. **2-Tool Cloudflare Code Mode Default:** `tools/list` exposes `search` and `execute` by default, deriving `.d.ts` signatures directly from `src/plus/domain-specs.mjs` with automated 100% parity verification.
2. **Realm Isolation (`deliverInVm`):** Every value crossing from host to `node:vm` (results, `batch()`, `state.get()`, plugins, errors) is sanitized and cloned into the VM realm. `_mcp_images` are stripped from VM copies while preserved in MCP `ImageContent` responses even when `ok === false`.
3. **Loopback-Only Control Planes:** `/ui`, `/admin/*`, CDP bridge, and Pulse X `LocalAuthServer.cs` reject non-loopback origins and tunnel forwarding headers with HTTP `403`.
4. **STA Marshaling & COM Cleanup (.NET 10):** All window, tray, hook, and UIA calls run on dedicated STA threads and release COM RCWs via `Marshal.FinalReleaseComObject` in `finally` blocks.
5. **Deterministic Teardown:** All timers call `.unref?.()` and clear in `finally`; `npm test` passes 100% without `--test-force-exit`.
