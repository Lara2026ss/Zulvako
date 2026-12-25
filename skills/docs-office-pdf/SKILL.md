---
name: docs-office-pdf
description: "Creation, reading, and auditing of Word (.docx), Excel (.xlsx), PDF (.pdf), and CSV files via Sakiro docs.* actions with clean human styling. Use when: generating or parsing Office/PDF/CSV documents, tables, or reports. Do NOT use when: editing source code files (use sakiro-agent-ops) or rendering 3D/video media (use blender-hd-mastery or video-director-studio)."
---

# Docs Office & PDF

## Stage 1: Trigger, Scope & Quality Standard

Use this skill for structured document workflows through Sakiro `docs.*`. Produces clean, sober, human-grade formatting free of clutter, mojibake, or placeholder brackets.

## Stage 2: Fast Document Workflow

1. **Read existing files cleanly:**
   - `await docs.wordRead(path)`
   - `await docs.excelRead(path)`
   - `await docs.pdfRead(path)`
   - `await docs.csv(path, "read")`
2. **Create structured documents:**
   - `await docs.wordCreate(path, { ... })`
   - `await docs.excelWrite(path, { rows: [...] })`
   - `await docs.pdfCreate(path, { text: "..." })` (accepts `text`, `content`, `body`, or `lines`)
   - `await docs.csv(path, rows)`
3. **Human typography rules:** consistent heading hierarchy, clean margins, legible muted palette, zero emojis, zero broken UTF-8 sequences.

## Stage 3: Guardrails & Verification

- Never copy raw assignment rubrics, placeholder brackets (`[TITLE]`), or hardcoded personal metadata into templates.
- Verify every generated file exists, has non-zero size, and contains clean UTF-8 without mojibake before finishing.
- Never embed local user paths in committed repository files.

## Autoactualización de Skill

Al completar tareas relevantes en este dominio, actualiza este skill en estilo **ADD-first** (agrega hechos verificados, formatos/opciones nuevas y la fecha `YYYY-MM-DD`; evita borrar reglas activas sin reemplazo confirmado).
