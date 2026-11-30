# Privacy Policy

**XMemo Workspace & Cross-Agent Canvas** (`yonro/xmemo-copilot`) is local-first by default.

## Local-first mode (zero account required)

- Every Canvas view (**Project & ADR**, **TODO Board**, **Cost Ledger**, and **Handoff Studio**) works locally without creating an XMemo account or signing in.
- Local workspace snapshots are stored on your machine under `~/.xmemo-copilot/canvas-workspaces/<workspaceKey>.json` (or `XMEMO_COPILOT_STORAGE_DIR` when explicitly set).
- The Canvas extension binds exclusively to `127.0.0.1` on an ephemeral port and makes **zero outbound network requests** on its own.
- No telemetry, analytics, or crash tracking is embedded in `plugins/xmemo`.

## Optional XMemo MCP cloud sync

- The bundled `plugins/xmemo/mcp.json` declares the remote Streamable HTTP endpoint `https://xmemo.dev/mcp` with a single non-secret attribution header (`X-Memory-OS-Agent-ID: "github-copilot"`).
- Cloud reads or writes occur only when you invoke XMemo MCP tools and complete the browser-based OAuth 2.1 + PKCE flow in GitHub Copilot.
- Data synced to `https://xmemo.dev` is governed by your XMemo account and workspace access controls.

## Secret hygiene

- Both local storage validation (`store.mjs`) and the bundled skills reject raw API keys, bearer tokens, cookies, private keys, and connection strings. Store redacted configuration paths or verification status instead of secret values.
