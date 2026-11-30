# Changelog

All notable changes to the standalone **XMemo Workspace & Cross-Agent Canvas** GitHub Copilot Agent Plugin (`yonro/xmemo-copilot`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this repository adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-04-20

### Added

- Standalone Agent Plugins 1.0 package under `plugins/xmemo` (`xmemo@1.0.0`), cleanly decoupled from `@xmemo/client` with zero runtime npm dependencies.
- Interactive **XMemo Workspace** Copilot Canvas (`com.github.copilot/extensions/xmemo-workspace`) featuring four side-panel views:
  - **Project & ADR Workspace** for active working state, accepted architectural decisions, and active constraints with file/PR citations.
  - **Interactive TODO Board** with Smart Focus prioritization, Kanban & List layouts, unclipped status/priority selectors, and one-click Copilot steering.
  - **Multi-Currency Cost Ledger** with per-currency horizontal category breakdown bars (`en-US` currency formatting), recurring vs. one-time splits, and a locale-neutral English month selector.
  - **Cross-Agent Handoff Studio** for verified evidence checkpoints across GitHub Copilot, Claude Code, Codex, ChatGPT, and Cursor.
- Dual Copilot SDK import resolver supporting both `@microsoft/copilot-sdk/extension` and `@github/copilot-sdk/extension`.
- Credential-free remote Streamable HTTP MCP configuration (`https://xmemo.dev/mcp`) for optional OAuth 2.1 + PKCE cross-agent cloud sync.
- Three focused skills: `xmemo-workspace-canvas`, `xmemo-cross-agent-handoff`, and `xmemo-decision-audit`.
- Automated 6-gate Agent Plugin validation (`scripts/check-agent-plugin.mjs`), Node test suite (`test/*.test.js`), and cross-platform GitHub Actions CI.
