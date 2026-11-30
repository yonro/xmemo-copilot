# Security Policy

**XMemo Workspace & Cross-Agent Canvas** (`yonro/xmemo-copilot`) is designed as a zero-dependency, least-privilege GitHub Copilot Agent Plugin.

## Security architecture

- **Pure zero-dependency plugin payload**: `plugins/xmemo/` uses only built-in Node.js modules (`node:http`, `node:fs/promises`, `node:crypto`, `node:child_process`) plus the host Copilot Extension SDK.
- **Loopback isolation & instance authentication**: Each Canvas instance binds to `127.0.0.1` on an ephemeral port and requires a per-instance 192-bit random `X-XMemo-Canvas-Token` header for state reads, mutations, and Copilot steering endpoints, with a 64 KiB JSON body cap.
- **Strict Content Security Policy & DOM safety**: Static Canvas responses enforce `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors *`, and `ui/app.js` renders untrusted strings exclusively via safe DOM APIs (`textContent`, never `innerHTML` or `insertAdjacentHTML`).
- **JSON-RPC stdio safety**: Extension modules never call `console.log(...)`, preventing accidental corruption of the Copilot extension JSON-RPC stdout transport.
- **Credential-free MCP config & secret rejection**: `plugins/xmemo/mcp.json` embeds zero tokens, API keys, or secret environment interpolations, and `WorkspaceStore` rejects inputs matching bearer tokens, API keys, private keys, or credentialed URLs.

## Reporting a vulnerability

Please report security vulnerabilities privately via [GitHub Security Advisories](https://github.com/yonro/xmemo-copilot/security/advisories/new) rather than opening a public issue with exploit details or sensitive material.
