/**
 * PSeInt Console Renderer & Window Capture Helpers.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { ErrorCode, ZulvakoError } from "../../contracts.mjs";
import { runPowerShell } from "./pseint-templates.mjs";

const execFileAsync = promisify(execFile);

export async function renderPseintConsolePng({ title, transcriptLines, outPath, theme = "classic" }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const payloadJson = JSON.stringify({
    title: title || "PSeInt - Ejecución",
    lines: transcriptLines,
    theme,
    outPath,
  });
  const b64 = Buffer.from(payloadJson, "utf8").toString("base64");

  const psScript = `
    Add-Type -AssemblyName System.Drawing
    $json = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
    $data = $json | ConvertFrom-Json
    $isDark = ($data.theme -eq 'dark')

    $bg = if ($isDark) { [System.Drawing.Color]::FromArgb(24, 26, 31) } else { [System.Drawing.Color]::FromArgb(255, 255, 255) }
    $titleBg = if ($isDark) { [System.Drawing.Color]::FromArgb(37, 40, 48) } else { [System.Drawing.Color]::FromArgb(240, 242, 245) }
    $borderCol = if ($isDark) { [System.Drawing.Color]::FromArgb(62, 68, 81) } else { [System.Drawing.Color]::FromArgb(190, 196, 204) }
    $titleTextCol = if ($isDark) { [System.Drawing.Color]::FromArgb(225, 229, 235) } else { [System.Drawing.Color]::FromArgb(30, 34, 40) }
    $outCol = if ($isDark) { [System.Drawing.Color]::FromArgb(229, 233, 240) } else { [System.Drawing.Color]::FromArgb(24, 24, 27) }
    $bannerCol = if ($isDark) { [System.Drawing.Color]::FromArgb(115, 201, 145) } else { [System.Drawing.Color]::FromArgb(0, 128, 64) }
    $inputCol = if ($isDark) { [System.Drawing.Color]::FromArgb(97, 175, 239) } else { [System.Drawing.Color]::FromArgb(0, 92, 185) }
    $errCol = if ($isDark) { [System.Drawing.Color]::FromArgb(224, 108, 117) } else { [System.Drawing.Color]::FromArgb(196, 30, 30) }

    $fontTitle = New-Object System.Drawing.Font("Segoe UI", 10, [System.Drawing.FontStyle]::Regular)
    $fontCode = New-Object System.Drawing.Font("Consolas", 12, [System.Drawing.FontStyle]::Regular)

    $padX = 20
    $titleH = 34
    $lineH = 24
    $lines = @($data.lines)
    $maxW = 620
    $tmpBmp = New-Object System.Drawing.Bitmap(10, 10)
    $tmpG = [System.Drawing.Graphics]::FromImage($tmpBmp)
    foreach ($ln in $lines) {
      $sz = $tmpG.MeasureString([string]$ln.text, $fontCode)
      if (($sz.Width + ($padX * 2) + 20) -gt $maxW) { $maxW = [int][Math]::Ceiling($sz.Width + ($padX * 2) + 20) }
    }
    $tmpG.Dispose(); $tmpBmp.Dispose()

    $width = [Math]::Min(1280, $maxW)
    $height = [Math]::Max(240, $titleH + ($lines.Count * $lineH) + 36)

    $bmp = New-Object System.Drawing.Bitmap($width, $height)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
    $g.Clear($bg)

    $titleBrush = New-Object System.Drawing.SolidBrush($titleBg)
    $g.FillRectangle($titleBrush, 0, 0, $width, $titleH)

    $borderPen = New-Object System.Drawing.Pen($borderCol, 1)
    $g.DrawRectangle($borderPen, 0, 0, $width - 1, $height - 1)
    $g.DrawLine($borderPen, 0, $titleH, $width, $titleH)

    $badgeBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(46, 125, 200))
    $g.FillRectangle($badgeBrush, 10, 8, 18, 18)
    $badgeFont = New-Object System.Drawing.Font("Segoe UI", 8, [System.Drawing.FontStyle]::Bold)
    $whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $g.DrawString("PS", $badgeFont, $whiteBrush, 10, 10)

    $titleTextBrush = New-Object System.Drawing.SolidBrush($titleTextCol)
    $g.DrawString([string]$data.title, $fontTitle, $titleTextBrush, 36, 7)

    $g.DrawString("_", $fontTitle, $titleTextBrush, $width - 78, 5)
    $g.DrawRectangle($borderPen, $width - 52, 11, 10, 10)
    $g.DrawString("x", $fontTitle, $titleTextBrush, $width - 26, 6)

    $y = $titleH + 16
    foreach ($ln in $lines) {
      $col = switch ($ln.kind) {
        'banner' { $bannerCol }
        'input' { $inputCol }
        'error' { $errCol }
        default { $outCol }
      }
      $b = New-Object System.Drawing.SolidBrush($col)
      $g.DrawString([string]$ln.text, $fontCode, $b, $padX, $y)
      $b.Dispose()
      $y += $lineH
    }

    $bmp.Save([string]$data.outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    $fontTitle.Dispose(); $fontCode.Dispose(); $badgeFont.Dispose()
    $titleBrush.Dispose(); $borderPen.Dispose(); $badgeBrush.Dispose(); $whiteBrush.Dispose(); $titleTextBrush.Dispose()
    Write-Output "$($width)x$($height)"
  `;

  const tmpPs1 = path.join(os.tmpdir(), `zulvako_pseint_con_${Date.now()}_${crypto.randomUUID().slice(0, 6)}.ps1`);
  fs.writeFileSync(tmpPs1, psScript, "utf8");
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", tmpPs1],
      { timeout: 15_000, windowsHide: true }
    );
    const dims = String(stdout || "").trim();
    const [w, h] = dims.split("x").map(Number);
    return { path: outPath, width: w || 0, height: h || 0, size_bytes: fs.statSync(outPath).size };
  } finally {
    try { fs.unlinkSync(tmpPs1); } catch {}
  }
}

export async function captureWindowByProcess({ processNames, launchExe, launchArgs, waitMs = 2500, outPath, closeAfter = false, preferScreenCopy = false }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  let spawnedPid = null;
  if (launchExe) {
    const child = spawn(launchExe, launchArgs, { detached: true, stdio: "ignore", windowsHide: false });
    spawnedPid = child.pid;
    child.unref();
  }

  const namesList = processNames.map((n) => `'${n.replace(/'/g, "''")}'`).join(",");
  const escapedOut = outPath.replace(/'/g, "''");

  const psScript = `
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    Add-Type -TypeDefinition '
      using System;
      using System.Runtime.InteropServices;
      public struct ZRect { public int Left; public int Top; public int Right; public int Bottom; }
      public class ZCapWin {
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out ZRect rect);
        [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
      }
    '
    $names = @(${namesList})
    $deadline = (Get-Date).AddMilliseconds(${Math.max(500, waitMs)})
    $proc = $null
    while ((Get-Date) -lt $deadline) {
      $proc = Get-Process -ErrorAction SilentlyContinue | Where-Object { $names -contains $_.ProcessName -and $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' } | Sort-Object StartTime -Descending | Select-Object -First 1
      if ($proc) { break }
      Start-Sleep -Milliseconds 200
    }
    if (-not $proc) { Write-Output 'NO_WINDOW'; exit 0 }

    $h = $proc.MainWindowHandle
    [ZCapWin]::ShowWindow($h, 9) | Out-Null
    [ZCapWin]::SetForegroundWindow($h) | Out-Null
    Start-Sleep -Milliseconds 1000

    $r = New-Object ZRect
    $ok = [ZCapWin]::GetWindowRect($h, [ref]$r)
    $w = $r.Right - $r.Left
    $ht = $r.Bottom - $r.Top
    if (-not $ok -or $w -le 20 -or $ht -le 20) {
      $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
      $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
      $bmp.Save('${escapedOut}', [System.Drawing.Imaging.ImageFormat]::Png)
      $g.Dispose(); $bmp.Dispose()
      $w = $b.Width; $ht = $b.Height
    } else {
      $bmp = New-Object System.Drawing.Bitmap($w, $ht)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      if (${preferScreenCopy ? "$true" : "$false"}) {
        $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $ht)))
      } else {
        $hdc = $g.GetHdc()
        $pwOk = [ZCapWin]::PrintWindow($h, $hdc, 2)
        if (-not $pwOk) { $pwOk = [ZCapWin]::PrintWindow($h, $hdc, 0) }
        $g.ReleaseHdc($hdc)
        if (-not $pwOk) {
          $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $ht)))
        }
      }
      $bmp.Save('${escapedOut}', [System.Drawing.Imaging.ImageFormat]::Png)
      $g.Dispose(); $bmp.Dispose()
    }
    ${closeAfter ? "try { $proc.CloseMainWindow() | Out-Null } catch {}" : ""}
    Write-Output "$($w)x$($ht)|$($proc.Id)|$($proc.MainWindowTitle)"
  `;

  const res = await runPowerShell(psScript, Math.max(12_000, waitMs + 6000));
  if (res === "NO_WINDOW") {
    throw new ZulvakoError(
      ErrorCode.TIMEOUT,
      `No se detectó la ventana de ${processNames.join("/")} dentro de ${waitMs}ms.`
    );
  }
  const [dims, pidStr, ...titleParts] = res.split("|");
  const [w, h] = dims.split("x").map(Number);
  return {
    path: outPath,
    width: w || 0,
    height: h || 0,
    size_bytes: fs.statSync(outPath).size,
    pid: Number(pidStr) || spawnedPid,
    window_title: titleParts.join("|"),
  };
}
