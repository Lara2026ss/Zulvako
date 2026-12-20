---
name: docs-office-pdf
description: "Creation, reading, and auditing of Word (.docx), Excel (.xlsx), PDF (.pdf), and CSV files via Zalvryx Plus docs.* actions with clean human styling. Use when: generating or parsing Office/PDF/CSV documents, tables, or reports. Do NOT use when: editing source code files (use zalvryx-agent-ops) or rendering 3D/video media (use blender-hd-mastery or video-director-studio)."
---

# Docs Office & PDF

## Trigger & Scope

Use this skill for structured document workflows through `docs.*` (replaces legacy `host/skills/academic-office-mastery`). Applies clean human formatting without clutter, mojibake, or placeholder brackets.

## Fast Workflow

1. Read existing files cleanly:
   - `await docs.wordRead(path)`
   - `await docs.excelRead(path)`
   - `await docs.pdfRead(path)`
   - `await docs.csv(path, "read")`
2. Create structured documents:
   - `await docs.wordCreate(path, { ... })`
   - `await docs.excelWrite(path, { rows: [...] })`
   - `await docs.pdfCreate(path, { text: "..." })` (accepts `text`, `content`, `body`, or `lines`)
   - `await docs.csv(path, rows)`
3. Keep typography sober (consistent heading hierarchy, clean margins, legible muted palette, no emojis or broken UTF-8 sequences).

## Guardrails & Verification

- Never copy raw assignment rubrics, placeholder brackets (`[TITLE]`), or hardcoded personal student metadata into templates.
- Verify created files exist, have non-zero size, and contain valid UTF-8 without mojibake before finishing.
- Never embed local user paths in committed repository files.
