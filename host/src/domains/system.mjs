/** Domain 4: System — Native Node.js OS telemetry, processes, redacted clipboard & screen capture. */

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { redactString, validateSafePath } from "../security/index.mjs";
import { PRODUCT_LABEL, PRODUCT_NAME, PRODUCT_VERSION, VERSION } from "../version.mjs";

const execFileAsync = promisify(execFile);
const clipboardHistory = [];
let cachedInstalledRamGb = undefined;

async function getInstalledRamGb() {
  if (cachedInstalledRamGb !== undefined) return cachedInstalledRamGb;
  if (process.platform !== "win32") {
    cachedInstalledRamGb = null;
    return null;
  }
  try {
    const out = await runPs(
      "$s = (Get-CimInstance Win32_PhysicalMemory -ErrorAction Stop | Measure-Object -Property Capacity -Sum).Sum; if ($s -gt 0) { [Console]::Write([Math]::Round($s / 1GB, 2)) }",
      6000
    );
    const val = Number(out.trim());
    if (Number.isFinite(val) && val > 0) {
      cachedInstalledRamGb = val;
      return val;
    }
  } catch {
    // Fallback to WMIC or null
  }
  cachedInstalledRamGb = null;
  return null;
}

function recordClipboard(text) {
  const safe = redactString(String(text || "").slice(0, 2000));
  if (!safe.trim()) return;
  if (clipboardHistory[0]?.preview === safe) return;
  clipboardHistory.unshift({ captured_at: new Date().toISOString(), preview: safe });
  if (clipboardHistory.length > 25) clipboardHistory.pop();
}

async function runPs(script, timeoutMs = 15_000) {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
  );
  return stdout.trim();
}

export function createSystemDomain() {
  const dom = new DomainDefinition(
    "System",
    "Telemetría del sistema Windows 11, procesos, portapapeles redactado, diagnóstico de sesión y capturas de pantalla."
  );

  dom.register({
    name: "get_telemetry",
    description: "Obtiene telemetría real de CPU, memoria (RAM instalada vs usable), sistema operativo y tiempo de actividad.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const ramUsableGb = Number((totalMem / 1024 ** 3).toFixed(2));
      const availableGb = Number((freeMem / 1024 ** 3).toFixed(2));
      const ramUsedPct = Number((((totalMem - freeMem) / totalMem) * 100).toFixed(1));
      const installedGb = await getInstalledRamGb();
      const ramInstalledGb = installedGb ?? ramUsableGb;
      const reservedGb = Number(Math.max(0, ramInstalledGb - ramUsableGb).toFixed(2));
      return {
        product: PRODUCT_LABEL,
        product_name: PRODUCT_NAME,
        version: PRODUCT_VERSION,
        technical_version: VERSION,
        runtime: `Node.js ${process.version}`,
        os: `${os.type()} ${os.release()}`,
        arch: os.arch(),
        cpu_logical_cores: os.cpus().length,
        ram_installed_gb: ramInstalledGb,
        ram_usable_gb: ramUsableGb,
        ram_used_pct: ramUsedPct,
        memory: {
          ram_installed_gb: ramInstalledGb,
          ram_usable_gb: ramUsableGb,
          ram_used_pct: ramUsedPct,
          hardware_reserved_gb: reservedGb,
          total_gb: ramUsableGb,
          available_gb: availableGb,
          percent: ramUsedPct,
        },
        uptime_hours: Number((os.uptime() / 3600).toFixed(2)),
      };
    },
  });

  dom.register({
    name: "get_environment_info",
    description: "Devuelve diagnóstico seguro de sesión, versión de Node.js, uptime y modo de aprobación activo.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async (_args, { engine }) => ({
      product: PRODUCT_NAME,
      version: VERSION,
      node_version: process.version,
      hostname: os.hostname(),
      uptime_hours: Number((os.uptime() / 3600).toFixed(2)),
      approval_mode: engine?.policyManager?.status()?.mode || "default",
    }),
  });

  dom.register({
    name: "list_processes",
    description: "Lista procesos activos ordenados por memoria residente.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      name_filter: z.string().default(""),
      limit: z.number().int().min(1).max(200).default(50),
    }).strict(),
    handler: async (args) => {
      const filt = args.name_filter.trim().toLowerCase();
      const raw = await runPs(
        "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 200 Id,ProcessName,@{N='MemMB';E={[Math]::Round($_.WorkingSet64/1MB,2)}} | ConvertTo-Json -Compress"
      );
      const parsed = raw ? JSON.parse(raw) : [];
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const filtered = arr
        .filter((p) => !filt || String(p.ProcessName || "").toLowerCase().includes(filt))
        .slice(0, args.limit)
        .map((p) => ({ pid: p.Id, name: p.ProcessName, memory_mb: p.MemMB }));
      return { count: filtered.length, processes: filtered };
    },
  });

  dom.register({
    name: "terminate_process",
    description: "Termina un proceso por PID (protege procesos críticos de Windows).",
    risk: RiskLevel.DESTRUCTIVE,
    inputSchema: z.object({ pid: z.number().int().min(4) }).strict(),
    handler: async (args) => {
      if (args.pid === process.pid) {
        throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, "No se permite terminar el propio servidor Zulvako Host.");
      }
      const name = await runPs(`(Get-Process -Id ${args.pid} -ErrorAction Stop).ProcessName`).catch(() => null);
      if (!name) throw new ZulvakoError(ErrorCode.NOT_FOUND, `PID ${args.pid} no existe.`);
      const protectedSet = new Set(["csrss", "lsass", "wininit", "services", "smss", "winlogon", "system"]);
      if (protectedSet.has(name.toLowerCase())) {
        throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, `Proceso crítico del sistema protegido: ${name}.`);
      }
      process.kill(args.pid, "SIGTERM");
      return { terminated: true, pid: args.pid, name };
    },
  });

  dom.register({
    name: "get_clipboard",
    description: "Lee el portapapeles de Windows redactando automáticamente posibles secretos.",
    risk: RiskLevel.SENSITIVE,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const text = await runPs("Get-Clipboard -Raw -ErrorAction SilentlyContinue");
      const safe = redactString(text);
      recordClipboard(safe);
      return { length: safe.length, text: safe };
    },
  });

  dom.register({
    name: "set_clipboard",
    description: "Escribe texto plano en el portapapeles de Windows.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({ text: z.string().max(100_000) }).strict(),
    handler: async (args) => {
      const b64 = Buffer.from(args.text, "utf8").toString("base64");
      await runPs(`$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')); Set-Clipboard -Value $t`);
      recordClipboard(args.text);
      return { copied: true, chars: args.text.length };
    },
  });

  dom.register({
    name: "clipboard_history",
    description: "Devuelve el historial reciente en memoria del portapapeles con secretos redactados.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => ({ items: [...clipboardHistory] }),
  });

  dom.register({
    name: "capture_screen",
    description: "Captura pantalla en formato PNG usando System.Drawing nativo de Windows.",
    risk: RiskLevel.SENSITIVE,
    inputSchema: z.object({
      output_path: z.string().optional(),
    }).strict(),
    handler: async (args) => {
      const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
      const defOut = path.join(localApp, "ZulvakoHost", "captures", `screen_${Date.now()}.png`);
      const outPath = args.output_path ? validateSafePath(args.output_path) : defOut;
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      const escaped = outPath.replace(/'/g, "''");
      const info = await runPs(`
        Add-Type -AssemblyName System.Windows.Forms, System.Drawing
        $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
        $bmp.Save('${escaped}', [System.Drawing.Imaging.ImageFormat]::Png)
        $g.Dispose(); $bmp.Dispose()
        Write-Output "$($b.Width)x$($b.Height)"
      `);
      const [w, h] = info.split("x").map(Number);
      return { path: outPath, width: w || 0, height: h || 0, size_bytes: fs.statSync(outPath).size };
    },
  });

  return dom;
}
