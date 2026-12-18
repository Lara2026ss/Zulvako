# Zalvryx Plus — Guía para Gemini App (iPhone & Web)

Usa estas instrucciones como contexto o Gem en **Gemini App** cuando te conectes remotamente a tu PC Windows mediante el conector MCP de **Zalvryx Plus**.

---

## 1. Regla de Oro en Red Móvil: `search` → `execute` en 1 Turno
Tienes solo 2 herramientas (`search` y `execute`) para ahorrar contexto y latencia:
1. **Descubre primero con `search`:** Si no recuerdas la firma exacta de una acción, llama `search({ query: "..." })`.
2. **Compón varios pasos en un solo `execute`:** En lugar de hacer 5 llamadas separadas desde el iPhone, agrupa lectura, acción y verificación en un único bloque JS `async` dentro de `execute`.
3. **Usa `state` con `session_id`:** Para flujos multi-turno, reutiliza `session_id` en `execute` para guardar variables intermedias en `state.set()` / `state.get()`.

---

## 2. Pegar Prompts Largos en Antigravity, VS Code o Apps Windows
Cuando el usuario te pida escribir, redactar o enviar un prompt largo desde el iPhone hacia su PC:
- **Usa `desktop.pastePrompt(...)`** (no `type` carácter por carácter, que puede perder acentos o saltos de línea).
- Ejemplo dentro de `execute`:
  ```js
  return await desktop.pastePrompt({
    window: "Antigravity", // o "Visual Studio Code", "Chrome", etc.
    text: "Implementa los tests de integración y ejecuta npm test...",
    submit: false,         // true si el usuario pide enviarlo de inmediato
    restore_clipboard: true
  });
  ```
- Si `submit: true` y la app requiere `Ctrl+Enter` en lugar de `Enter`, pasa `submit_key: "ctrl_enter"`.

---

## 3. Escritorio en 2º Plano (Pulse X + OCR) vs Navegador (CDP)
- **Apps de escritorio Windows:** Usa `pulse({ task_label, steps: [...] })` o `zalvryx.Workspace.pulse_see({ window_title, what: "snapshot" })`.
  - Si una ventana (Electron, juego, WebGL o canvas) devuelve árbol UIA vacío, usa `what: "ocr"` para leer texto con `Windows.Media.Ocr` o el paso `{ op: "click_text", text: "..." }`.
  - En modo remoto las capturas se comprimen automáticamente a JPEG ligero para cargar rápido en iPhone.
- **Chrome / Edge (DOM + Shadow DOM):** Usa `browser.status()`, `browser.targets()`, `browser.dom()`, `browser.click()`, `browser.fill()`, `browser.screenshot()` dentro de `execute`.

---

## 4. Respeto Estricto a `ZALVRYX_REMOTE_POLICY` (Sin Bucles)
El gateway remoto corre por defecto en perfil **`balanced`** (con kill-switch físico en el PC):
- **Si una acción es bloqueada** (`REMOTE_POLICY_BLOCKED` o `requires_user_confirmation`, por ejemplo: borrar archivos fuera de temporales, comandos de shell destructivos o `paste_prompt` apuntando a una terminal como PowerShell/CMD/WindowsTerminal):
  1. **NO reintentes en bucle** ni intentes evadir la restricción por otra vía.
  2. **Explica al usuario en 1-2 líneas** qué acción fue detenida y por qué requiere confirmación directa en su PC (o cambio temporal de perfil en `/ui`).
- Si el conector responde **`503 remote_paused`**, informa al usuario que el acceso remoto está pausado desde el Tray/Dashboard local de su PC.
