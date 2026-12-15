@echo off
setlocal EnableDelayedExpansion
title Instalador de Skill - Academic Office Mastery
chcp 65001 >nul 2>&1

set "SCRIPT_DIR=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%Install-Skill.ps1" %*
set "EXIT_CODE=%errorlevel%"

for %%A in (%*) do (
    if /i "%%~A"=="-SelfTest" exit /b %EXIT_CODE%
)

if %EXIT_CODE% equ 0 (
    echo.
    echo Presione cualquier tecla para continuar...
    pause >nul
)
exit /b %EXIT_CODE%
