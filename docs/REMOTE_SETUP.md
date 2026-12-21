# Zulvako Remote Setup Guide (Streamable HTTP + OAuth 2.1)

## 1. Preflight Check

```bash
npm run remote:check
```

## 2. Start the Remote Gateway

```bash
npm run remote
```

- **Local Sakura Dashboard (loopback-only):** `http://127.0.0.1:8765/ui`
- **MCP Endpoint:** `<public-tunnel-url>/mcp`
- **Default Policy:** `ZULVAKO_REMOTE_POLICY=balanced` (`readonly` and `full` opt-in)

## 3. Connect Gemini App (iPhone & Web)

1. Copy the public HTTPS `/mcp` URL shown in the terminal or local `/ui` dashboard.
2. Add it as a Custom MCP Server in Gemini App using OAuth 2.1 (PKCE `S256` and RFC 9728 Protected Resource Metadata are discovered automatically).
3. Approve the pairing request using the 6-digit PIN displayed in `http://127.0.0.1:8765/ui`.
4. Pair with the companion skill in `skills/zulvako-gemini-app/SKILL.md`.
