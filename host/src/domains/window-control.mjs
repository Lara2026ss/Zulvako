/** Domain 12: WindowControl — Structured Windows 11 Window Enumeration, Focus & Geometry via Win32 PowerShell P/Invoke. */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";

const execFileAsync = promisify(execFile);

async function runPs(script) {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { timeout: 12_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
  );
  return stdout.trim();
}

export function createWindowControlDomain() {
  const dom = new DomainDefinition(
    "WindowControl",
    "Gestión estructurada de ventanas nativas de Windows 11 (enumeración HWND, foco, estado y geometría)."
  );

  dom.register({
    name: "list_windows",
    description: "Enumera ventanas visibles de escritorio con su HWND, título y proceso.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ title_filter: z.string().default("") }).strict(),
    handler: async (args) => {
      const filt = args.title_filter.trim().toLowerCase();
      const raw = await runPs(
        "Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Select-Object @{N='hwnd';E={[Int64]$_.MainWindowHandle}},@{N='title';E={$_.MainWindowTitle}},@{N='pid';E={$_.Id}},@{N='process';E={$_.ProcessName}} | ConvertTo-Json -Compress"
      );
      const parsed = raw ? JSON.parse(raw) : [];
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const windows = arr.filter((w) => !filt || String(w.title || "").toLowerCase().includes(filt));
      return { count: windows.length, windows };
    },
  });

  dom.register({
    name: "control_window",
    description: "Cambia el estado de una ventana nativa (focus, minimize, maximize, restore).",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      hwnd: z.number().int().min(1),
      action: z.enum(["focus", "minimize", "maximize", "restore"]),
    }).strict(),
    handler: async (args) => {
      const cmdMap = { minimize: 6, maximize: 3, restore: 9, focus: 9 };
      const sw = cmdMap[args.action];
      const res = await runPs(`
        Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class ZWin { [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); }'
        $h = [IntPtr]::new(${args.hwnd})
        if (-not [ZWin]::IsWindow($h)) { Write-Output 'INVALID'; exit 0 }
        [ZWin]::ShowWindow($h, ${sw}) | Out-Null
        ${args.action === "focus" ? "[ZWin]::SetForegroundWindow($h) | Out-Null" : ""}
        Write-Output 'OK'
      `);
      if (res === "INVALID") throw new ZulvakoError(ErrorCode.NOT_FOUND, `HWND ${args.hwnd} no corresponde a una ventana válida.`);
      return { hwnd: args.hwnd, action: args.action, ok: true };
    },
  });

  dom.register({
    name: "move_resize_window",
    description: "Mueve y redimensiona una ventana de escritorio mediante Win32 MoveWindow.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      hwnd: z.number().int().min(1),
      x: z.number().int(),
      y: z.number().int(),
      width: z.number().int().min(120).max(7680),
      height: z.number().int().min(80).max(4320),
    }).strict(),
    handler: async (args) => {
      const res = await runPs(`
        Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class ZWinMove { [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int X, int Y, int W, int H, bool R); }'
        $h = [IntPtr]::new(${args.hwnd})
        if (-not [ZWinMove]::IsWindow($h)) { Write-Output 'INVALID'; exit 0 }
        $ok = [ZWinMove]::MoveWindow($h, ${args.x}, ${args.y}, ${args.width}, ${args.height}, $true)
        Write-Output $ok
      `);
      if (res === "INVALID") throw new ZulvakoError(ErrorCode.NOT_FOUND, `HWND ${args.hwnd} no válido.`);
      return { moved: res.toLowerCase() === "true", hwnd: args.hwnd };
    },
  });

  return dom;
}
