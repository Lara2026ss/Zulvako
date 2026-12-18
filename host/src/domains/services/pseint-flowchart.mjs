/**
 * PSeInt Flowchart PNG Renderer.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parsePseintFlowchartTree } from "./pseint-flowchart-parser.mjs";

const execFileAsync = promisify(execFile);

export async function renderPseintFlowchartPng({ title, sourceText, outPath, theme = "classic" }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tree = parsePseintFlowchartTree(sourceText);
  const payload = JSON.stringify({ title, tree, outPath, theme });
  const b64 = Buffer.from(payload, "utf8").toString("base64");

  const psScript = `
    Add-Type -AssemblyName System.Drawing
    $json = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
    $data = $json | ConvertFrom-Json
    $isDark = ($data.theme -eq 'dark')

    $bgCol = if ($isDark) { [System.Drawing.Color]::FromArgb(24, 26, 31) } else { [System.Drawing.Color]::FromArgb(255, 255, 255) }
    $titleBg = if ($isDark) { [System.Drawing.Color]::FromArgb(37, 40, 48) } else { [System.Drawing.Color]::FromArgb(240, 242, 245) }
    $borderCol = if ($isDark) { [System.Drawing.Color]::FromArgb(62, 68, 81) } else { [System.Drawing.Color]::FromArgb(190, 196, 204) }
    $titleTextCol = if ($isDark) { [System.Drawing.Color]::FromArgb(225, 229, 235) } else { [System.Drawing.Color]::FromArgb(30, 34, 40) }
    $textCol = if ($isDark) { [System.Drawing.Color]::FromArgb(235, 238, 244) } else { [System.Drawing.Color]::FromArgb(20, 24, 32) }
    $arrowCol = [System.Drawing.Color]::FromArgb(196, 36, 36)

    $fontTitle = New-Object System.Drawing.Font("Segoe UI", 10, [System.Drawing.FontStyle]::Regular)
    $fontNode = New-Object System.Drawing.Font("Consolas", 10.5, [System.Drawing.FontStyle]::Regular)
    $fontLabel = New-Object System.Drawing.Font("Segoe UI", 9, [System.Drawing.FontStyle]::Bold)

    $tmpBmp = New-Object System.Drawing.Bitmap(10, 10)
    $tmpG = [System.Drawing.Graphics]::FromImage($tmpBmp)

    function Measure-NodeBox($text, $minW, $padX) {
      $sz = $tmpG.MeasureString([string]$text, $fontNode)
      $w = [Math]::Max($minW, [int][Math]::Ceiling($sz.Width) + $padX)
      return $w
    }

    $gapY = 26
    $gapX = 34
    $nodeH = 38
    $diamondH = 58

    function Measure-List($nodes) {
      $totalH = 0
      $maxW = 180
      $arr = @($nodes)
      for ($i = 0; $i -lt $arr.Count; $i++) {
        $n = $arr[$i]
        if ($n.type -eq 'if') {
          $dw = Measure-NodeBox $n.text 150 70
          $tSz = Measure-List $n.thenBranch
          $eSz = Measure-List $n.elseBranch
          $brW = $tSz.w + $eSz.w + $gapX
          $w = [Math]::Max($dw, $brW)
          $h = $diamondH + $gapY + [Math]::Max($tSz.h, $eSz.h) + $gapY
          if ($w -gt $maxW) { $maxW = $w }
          $totalH += $h
        } elseif ($n.type -eq 'switch') {
          $dw = Measure-NodeBox ("Segun " + $n.text) 160 70
          $colsW = 0
          $maxColH = 20
          $cs = @($n.cases)
          for ($c = 0; $c -lt $cs.Count; $c++) {
            $cSz = Measure-List $cs[$c].body
            $cw = [Math]::Max($cSz.w, (Measure-NodeBox $cs[$c].label 80 28))
            $colsW += $cw
            if ($c -lt $cs.Count - 1) { $colsW += 18 }
            if ($cSz.h -gt $maxColH) { $maxColH = $cSz.h }
          }
          $w = [Math]::Max($dw, $colsW)
          $h = $diamondH + $gapY + $maxColH + $gapY + 18
          if ($w -gt $maxW) { $maxW = $w }
          $totalH += $h
        } elseif ($n.type -eq 'loop') {
          $lw = Measure-NodeBox $n.text 160 56
          $bSz = Measure-List $n.body
          $w = [Math]::Max($lw, $bSz.w + 48)
          $h = $nodeH + $gapY + $bSz.h + $gapY
          if ($w -gt $maxW) { $maxW = $w }
          $totalH += $h
        } else {
          $nw = Measure-NodeBox $n.text 150 48
          if ($nw -gt $maxW) { $maxW = $nw }
          $totalH += $nodeH
        }
        if ($i -lt $arr.Count - 1) { $totalH += $gapY }
      }
      if ($arr.Count -eq 0) { $totalH = 10 }
      return @{ w = $maxW; h = $totalH }
    }

    $treeArr = @($data.tree)
    $layout = Measure-List $treeArr
    $tmpG.Dispose(); $tmpBmp.Dispose()

    $titleH = 34
    $padOuter = 36
    $width = [Math]::Max(520, $layout.w + ($padOuter * 2))
    $height = [Math]::Max(320, $titleH + $layout.h + ($padOuter * 2))

    $bmp = New-Object System.Drawing.Bitmap($width, $height)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
    $g.Clear($bgCol)

    $titleBrush = New-Object System.Drawing.SolidBrush($titleBg)
    $g.FillRectangle($titleBrush, 0, 0, $width, $titleH)
    $borderPen = New-Object System.Drawing.Pen($borderCol, 1)
    $g.DrawRectangle($borderPen, 0, 0, $width - 1, $height - 1)
    $g.DrawLine($borderPen, 0, $titleH, $width, $titleH)
    $titleTextBrush = New-Object System.Drawing.SolidBrush($titleTextCol)
    $g.DrawString([string]$data.title, $fontTitle, $titleTextBrush, 14, 7)

    $arrowPen = New-Object System.Drawing.Pen($arrowCol, 1.8)
    $arrowBrush = New-Object System.Drawing.SolidBrush($arrowCol)
    $textBrush = New-Object System.Drawing.SolidBrush($textCol)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center

    function Draw-Arrow($x1, $y1, $x2, $y2) {
      $g.DrawLine($arrowPen, [float]$x1, [float]$y1, [float]$x2, [float]$y2)
      if ($y2 -gt $y1) {
        $pts = @(
          (New-Object System.Drawing.PointF($x2, $y2)),
          (New-Object System.Drawing.PointF(($x2 - 4), ($y2 - 7))),
          (New-Object System.Drawing.PointF(($x2 + 4), ($y2 - 7)))
        )
        $g.FillPolygon($arrowBrush, $pts)
      }
    }

    function Draw-SingleNode($n, $cx, $y) {
      if ($n.type -eq 'start' -or $n.type -eq 'end') {
        $w = [Math]::Max(150, [int][Math]::Ceiling(($g.MeasureString([string]$n.text, $fontNode)).Width) + 48)
        $x = $cx - ($w / 2)
        $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 250, 232))
        $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(196, 160, 56), 1.6)
        $path = New-Object System.Drawing.Drawing2D.GraphicsPath
        $r = $nodeH
        $path.AddArc($x, $y, $r, $r, 90, 180)
        $path.AddArc($x + $w - $r, $y, $r, $r, 270, 180)
        $path.CloseFigure()
        $g.FillPath($fill, $path); $g.DrawPath($pen, $path)
        $g.DrawString([string]$n.text, $fontNode, $textBrush, (New-Object System.Drawing.RectangleF($x, $y, $w, $nodeH)), $sf)
        $fill.Dispose(); $pen.Dispose(); $path.Dispose()
        return $nodeH
      } elseif ($n.type -eq 'output' -or $n.type -eq 'input') {
        $w = [Math]::Max(150, [int][Math]::Ceiling(($g.MeasureString([string]$n.text, $fontNode)).Width) + 54)
        $x = $cx - ($w / 2)
        $sk = 12
        $pts = @(
          (New-Object System.Drawing.PointF(($x + $sk), $y)),
          (New-Object System.Drawing.PointF(($x + $w), $y)),
          (New-Object System.Drawing.PointF(($x + $w - $sk), ($y + $nodeH))),
          (New-Object System.Drawing.PointF($x, ($y + $nodeH)))
        )
        if ($n.type -eq 'output') {
          $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(236, 252, 238))
          $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(72, 168, 86), 1.6)
        } else {
          $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(254, 236, 244))
          $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(196, 92, 136), 1.6)
        }
        $g.FillPolygon($fill, $pts); $g.DrawPolygon($pen, $pts)
        $g.DrawString([string]$n.text, $fontNode, $textBrush, (New-Object System.Drawing.RectangleF(($x + 8), $y, ($w - 16), $nodeH)), $sf)
        $fill.Dispose(); $pen.Dispose()
        return $nodeH
      } else {
        $w = [Math]::Max(150, [int][Math]::Ceiling(($g.MeasureString([string]$n.text, $fontNode)).Width) + 40)
        $x = $cx - ($w / 2)
        $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 252, 235))
        $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(196, 176, 72), 1.6)
        $g.FillRectangle($fill, $x, $y, $w, $nodeH); $g.DrawRectangle($pen, $x, $y, $w, $nodeH)
        $g.DrawString([string]$n.text, $fontNode, $textBrush, (New-Object System.Drawing.RectangleF($x, $y, $w, $nodeH)), $sf)
        $fill.Dispose(); $pen.Dispose()
        return $nodeH
      }
    }

    function Draw-List($nodes, $cx, $startY) {
      $y = $startY
      $arr = @($nodes)
      for ($i = 0; $i -lt $arr.Count; $i++) {
        $n = $arr[$i]
        if ($n.type -eq 'if') {
          $dw = [Math]::Max(160, [int][Math]::Ceiling(($g.MeasureString([string]$n.text, $fontNode)).Width) + 74)
          $pts = @(
            (New-Object System.Drawing.PointF($cx, $y)),
            (New-Object System.Drawing.PointF(($cx + ($dw / 2)), ($y + ($diamondH / 2)))),
            (New-Object System.Drawing.PointF($cx, ($y + $diamondH))),
            (New-Object System.Drawing.PointF(($cx - ($dw / 2)), ($y + ($diamondH / 2))))
          )
          $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(234, 243, 255))
          $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(88, 134, 206), 1.6)
          $g.FillPolygon($fill, $pts); $g.DrawPolygon($pen, $pts)
          $g.DrawString([string]$n.text, $fontNode, $textBrush, (New-Object System.Drawing.RectangleF(($cx - ($dw / 2) + 14), $y, ($dw - 28), $diamondH)), $sf)
          $fill.Dispose(); $pen.Dispose()

          $tSz = Measure-List $n.thenBranch
          $eSz = Measure-List $n.elseBranch
          $totalBrW = $tSz.w + $eSz.w + $gapX
          $leftCx = $cx - ($totalBrW / 2) + ($eSz.w / 2)
          $rightCx = $cx + ($totalBrW / 2) - ($tSz.w / 2)
          $midY = $y + ($diamondH / 2)
          $brTopY = $y + $diamondH + $gapY
          $maxBrH = [Math]::Max($tSz.h, $eSz.h)
          $joinY = $brTopY + $maxBrH + $gapY

          $g.DrawString("F", $fontLabel, $arrowBrush, ($cx - ($dw / 2) - 16), ($midY - 16))
          $g.DrawString("V", $fontLabel, $arrowBrush, ($cx + ($dw / 2) + 4), ($midY - 16))

          $g.DrawLine($arrowPen, [float]($cx - ($dw / 2)), [float]$midY, [float]$leftCx, [float]$midY)
          if (@($n.elseBranch).Count -gt 0) {
            Draw-Arrow $leftCx $midY $leftCx $brTopY
            $endL = Draw-List $n.elseBranch $leftCx $brTopY
            $g.DrawLine($arrowPen, [float]$leftCx, [float]$endL, [float]$leftCx, [float]$joinY)
          } else {
            $g.DrawLine($arrowPen, [float]$leftCx, [float]$midY, [float]$leftCx, [float]$joinY)
          }

          $g.DrawLine($arrowPen, [float]($cx + ($dw / 2)), [float]$midY, [float]$rightCx, [float]$midY)
          if (@($n.thenBranch).Count -gt 0) {
            Draw-Arrow $rightCx $midY $rightCx $brTopY
            $endR = Draw-List $n.thenBranch $rightCx $brTopY
            $g.DrawLine($arrowPen, [float]$rightCx, [float]$endR, [float]$rightCx, [float]$joinY)
          } else {
            $g.DrawLine($arrowPen, [float]$rightCx, [float]$midY, [float]$rightCx, [float]$joinY)
          }

          $g.DrawLine($arrowPen, [float]$leftCx, [float]$joinY, [float]$rightCx, [float]$joinY)
          $y = $joinY
        } elseif ($n.type -eq 'switch') {
          $dw = [Math]::Max(170, [int][Math]::Ceiling(($g.MeasureString(("Segun " + [string]$n.text), $fontNode)).Width) + 74)
          $pts = @(
            (New-Object System.Drawing.PointF($cx, $y)),
            (New-Object System.Drawing.PointF(($cx + ($dw / 2)), ($y + ($diamondH / 2)))),
            (New-Object System.Drawing.PointF($cx, ($y + $diamondH))),
            (New-Object System.Drawing.PointF(($cx - ($dw / 2)), ($y + ($diamondH / 2))))
          )
          $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(234, 243, 255))
          $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(88, 134, 206), 1.6)
          $g.FillPolygon($fill, $pts); $g.DrawPolygon($pen, $pts)
          $g.DrawString(("Segun " + [string]$n.text), $fontNode, $textBrush, (New-Object System.Drawing.RectangleF(($cx - ($dw / 2) + 14), $y, ($dw - 28), $diamondH)), $sf)
          $fill.Dispose(); $pen.Dispose()

          $cs = @($n.cases)
          $colWidths = @()
          $totalColsW = 0
          $maxColH = 20
          for ($c = 0; $c -lt $cs.Count; $c++) {
            $cSz = Measure-List $cs[$c].body
            $cw = [Math]::Max($cSz.w, (Measure-NodeBox $cs[$c].label 80 28))
            $colWidths += $cw
            $totalColsW += $cw
            if ($c -lt $cs.Count - 1) { $totalColsW += 18 }
            if ($cSz.h -gt $maxColH) { $maxColH = $cSz.h }
          }
          $busY = $y + $diamondH + 14
          $brTopY = $busY + 26
          $joinY = $brTopY + $maxColH + $gapY
          $g.DrawLine($arrowPen, [float]$cx, [float]($y + $diamondH), [float]$cx, [float]$busY)

          $curX = $cx - ($totalColsW / 2)
          $firstCx = $curX + ($colWidths[0] / 2)
          $lastCx = $firstCx
          for ($c = 0; $c -lt $cs.Count; $c++) {
            $colCx = $curX + ($colWidths[$c] / 2)
            $lastCx = $colCx
            $g.DrawString([string]$cs[$c].label, $fontLabel, $arrowBrush, ($colCx - 16), ($busY - 16))
            Draw-Arrow $colCx $busY $colCx $brTopY
            $endC = Draw-List $cs[$c].body $colCx $brTopY
            $g.DrawLine($arrowPen, [float]$colCx, [float]$endC, [float]$colCx, [float]$joinY)
            $curX += $colWidths[$c] + 18
          }
          $g.DrawLine($arrowPen, [float]$firstCx, [float]$busY, [float]$lastCx, [float]$busY)
          $g.DrawLine($arrowPen, [float]$firstCx, [float]$joinY, [float]$lastCx, [float]$joinY)
          $y = $joinY
        } elseif ($n.type -eq 'loop') {
          $h = Draw-SingleNode $n $cx $y
          $bTop = $y + $h + $gapY
          Draw-Arrow $cx ($y + $h) $cx $bTop
          $bEnd = Draw-List $n.body $cx $bTop
          $y = $bEnd + $gapY
        } else {
          $h = Draw-SingleNode $n $cx $y
          $y += $h
        }
        if ($i -lt $arr.Count - 1) {
          Draw-Arrow $cx $y $cx ($y + $gapY)
          $y += $gapY
        }
      }
      return $y
    }

    Draw-List $treeArr ($width / 2) ($titleH + $padOuter) | Out-Null

    $bmp.Save([string]$data.outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    $fontTitle.Dispose(); $fontNode.Dispose(); $fontLabel.Dispose()
    $titleBrush.Dispose(); $borderPen.Dispose(); $titleTextBrush.Dispose()
    $arrowPen.Dispose(); $arrowBrush.Dispose(); $textBrush.Dispose()
    Write-Output "$($width)x$($height)"
  `;

  const tmpPs1 = path.join(os.tmpdir(), `zalvryx_pseint_flow_${Date.now()}_${crypto.randomUUID().slice(0, 6)}.ps1`);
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
