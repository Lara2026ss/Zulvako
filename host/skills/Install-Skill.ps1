<#
.SYNOPSIS
    Zalvryx Documents Skill Installer (Academic Office Mastery)
.DESCRIPTION
    Instala el skill oficial de Zalvryx Documents en el cliente o agente deseado
    (Google Antigravity, Claude Code, OpenAI Codex, Cursor o ruta personalizada).
#>
param(
    [string]$TargetAgent = "",
    [string]$CustomPath = "",
    [switch]$SelfTest
)

try {
    [Console]::InputEncoding = [System.Text.Encoding]::UTF8
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $OutputEncoding = [System.Text.Encoding]::UTF8
} catch {}

if ($SelfTest) {
    Write-Output (ConvertTo-Json @{ ok = $true; skill = "academic-office-mastery"; version = "2.3.0" } -Compress)
    exit 0
}

$skillSourceDir = $PSScriptRoot
$skillFile = Join-Path $skillSourceDir "academic-office-mastery\SKILL.md"

if (-not (Test-Path -LiteralPath $skillFile)) {
    Write-Host "[ERROR CRÍTICO] No se localizó el archivo de skill: $skillFile" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "+======================================================================+" -ForegroundColor Cyan
Write-Host "|  INSTALADOR DE SKILL :: ACADEMIC OFFICE MASTERY V2.3.0               |" -ForegroundColor Cyan
Write-Host "|  Ingeniería Documental de Alta Fidelidad para Agentes de Código      |" -ForegroundColor DarkCyan
Write-Host "+======================================================================+" -ForegroundColor Cyan
Write-Host ""
Write-Host "Selecciona el entorno o agente en el que deseas instalar el skill:" -ForegroundColor White
Write-Host ""
Write-Host "  [1] Google Antigravity / Gemini (~/.gemini/config/skills)" -ForegroundColor White
Write-Host "  [2] Claude Code (~/.claude/skills)" -ForegroundColor White
Write-Host "  [3] OpenAI Codex (~/.codex/skills)" -ForegroundColor White
Write-Host "  [4] Cursor IDE / Workspace (~/.cursor/skills)" -ForegroundColor White
Write-Host "  [5] Ruta personalizada (Ingresar directorio manualmente)" -ForegroundColor White
Write-Host "  [0] Salir sin instalar" -ForegroundColor Yellow
Write-Host ""

$choice = if ($TargetAgent) { $TargetAgent } else { Read-Host "Ingresa tu opción [1-5, o 0 para salir]" }

$destBase = ""
switch ($choice) {
    "1" { $destBase = Join-Path $env:USERPROFILE ".gemini\config\skills" }
    "2" { $destBase = Join-Path $env:USERPROFILE ".claude\skills" }
    "3" { $destBase = Join-Path $env:USERPROFILE ".codex\skills" }
    "4" { $destBase = Join-Path $env:USERPROFILE ".cursor\skills" }
    "5" {
        $destBase = if ($CustomPath) { $CustomPath } else { Read-Host "Ingresa la ruta absoluta del directorio de skills" }
    }
    "0" {
        Write-Host "Instalación cancelada por el usuario." -ForegroundColor Yellow
        exit 0
    }
    default {
        Write-Host "[ERROR] Opción no válida seleccionada." -ForegroundColor Red
        exit 1
    }
}

if ([string]::IsNullOrWhiteSpace($destBase)) {
    Write-Host "[ERROR] La ruta de destino no puede estar vacía." -ForegroundColor Red
    exit 1
}

$destSkillDir = Join-Path $destBase "academic-office-mastery"

try {
    if (-not (Test-Path -LiteralPath $destSkillDir)) {
        New-Item -ItemType Directory -Path $destSkillDir -Force | Out-Null
    }
    Copy-Item -Path (Join-Path (Join-Path $skillSourceDir "academic-office-mastery") "*") -Destination $destSkillDir -Recurse -Force
    Write-Host ""
    Write-Host "+======================================================================+" -ForegroundColor Green
    Write-Host "|            SKILL INSTALADO Y CONFIGURADO CON ÉXITO                  |" -ForegroundColor Green
    Write-Host "+======================================================================+" -ForegroundColor Green
    Write-Host "  * Skill      : academic-office-mastery V2.3.0" -ForegroundColor White
    Write-Host "  * Destino    : $destSkillDir" -ForegroundColor White
    Write-Host "+======================================================================+" -ForegroundColor Green
    Write-Host ""
} catch {
    Write-Host "[ERROR CRÍTICO] No se pudo instalar el skill: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
