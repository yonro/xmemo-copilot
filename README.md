# XMemo Workspace & Cross-Agent Canvas for GitHub Copilot

[English](./README.md) · [简体中文](./README_CN.md) · [Plugin Package (`plugins/xmemo`)](./plugins/xmemo/README.md) · [Changelog](./CHANGELOG.md) · [Privacy](./PRIVACY.md) · [Security](./SECURITY.md)

![XMemo Workspace & Cross-Agent Canvas Preview](./plugins/xmemo/assets/preview.png)

**XMemo Workspace & Cross-Agent Canvas** is a standalone, zero-dependency, **local-first** GitHub Copilot Agent Plugin ([Agent Plugins 1.0](https://agent-plugins.org)) that adds an interactive four-view engineering workbench to GitHub Copilot's side panel.

- **Immediate local value — zero XMemo account required**: Every view persists locally under `~/.xmemo-copilot/canvas-workspaces/<workspaceKey>.json` with zero outbound network requests and zero telemetry.
- **Optional XMemo OAuth 2.1 + PKCE sync**: Includes a credential-free Streamable HTTP `mcp.json` (`https://xmemo.dev/mcp`) when you want shared project memory, TODOs, cost ledgers, and cross-agent handoffs across GitHub Copilot, Claude Code, Codex, ChatGPT, and Cursor.
- **Pure installable payload**: `plugins/xmemo/` contains only the zero-dependency plugin runtime, skills, and preview asset—no dev scripts, `node_modules`, or test bloat.

---

## Four Interactive Copilot Canvas Views

1. **Project & ADR Workspace (`project`)**
   Track the active branch working state, one exact next action, blockers, accepted Architectural Decision Records (ADRs), and active engineering constraints backed by repository file and PR citations. Includes one-click **Audit against repo** steering back into Copilot.
2. **Interactive TODO Board (`todos`)**
   Prioritize work with **Smart Focus**, toggle between four-column **Kanban** (`Open`, `In progress`, `Blocked`, `Completed`) and **List** views, filter by priority/project/tag, and steer any item directly into Copilot (**Work in Copilot**).
3. **Multi-Currency Cost Ledger (`ledger`)**
   Track AI token credits, developer subscriptions, and infrastructure spend. Groups horizontal category breakdown bars **per currency** with `en-US` currency formatting (preventing high-denomination currencies such as `JPY` from compressing `USD` bars) and uses a locale-neutral English `YYYY-MM` month selector.
4. **Cross-Agent Handoff Studio (`handoff`)**
   Record evidence-backed checkpoints—verified outcomes, open risks or drift, exact git branch/commit, and a single next action—before switching between GitHub Copilot, Claude Code, Codex, ChatGPT, or Cursor.

---

## Plugin Architecture & Components

| Component | Path | Purpose |
| --- | --- | --- |
| Plugin Manifest | `plugins/xmemo/plugin.json` | Agent Plugins 1.0 manifest (`xmemo@1.0.0`) |
| Remote MCP Config | `plugins/xmemo/mcp.json` | Credential-free Streamable HTTP config (`https://xmemo.dev/mcp`, OAuth 2.1 + PKCE) |
| Canvas Extension | `plugins/xmemo/com.github.copilot/extensions/xmemo-workspace/` | Loopback `127.0.0.1` HTTP + SSE Canvas with dual `@microsoft/copilot-sdk` / `@github/copilot-sdk` resolver |
| Typed Canvas Actions | `extension-runtime.mjs` | `get_snapshot`, `hydrate_from_xmemo`, `update_working_state`, `upsert_decision`, `upsert_todo`, `set_todo_status`, `add_ledger_entry`, `record_handoff`, `switch_tab` |
| Skill: Workspace Canvas | `plugins/xmemo/skills/xmemo-workspace-canvas/SKILL.md` | Orchestrates local-first Canvas views and optional XMemo cloud hydration |
| Skill: Cross-Agent Handoff | `plugins/xmemo/skills/xmemo-cross-agent-handoff/SKILL.md` | Produces and resumes verified multi-agent checkpoints |
| Skill: Decision Audit | `plugins/xmemo/skills/xmemo-decision-audit/SKILL.md` | Audits recorded ADRs and constraints against live repository files |

---

## Installation & Quick Start

### Install in GitHub Copilot CLI / App

```bash
copilot plugin install yonro/xmemo-copilot:plugins/xmemo
```

Or install from a local checkout:

```bash
git clone https://github.com/yonro/xmemo-copilot.git
copilot plugin install ./xmemo-copilot/plugins/xmemo
```

### Example Prompts

- *"Open the XMemo Workspace canvas, record our accepted ADR to keep `plugins/xmemo` zero-dependency, and add our release checklist TODOs."*
- *"Open the Cost Ledger tab in XMemo Workspace and log monthly AI usage and design tool subscriptions across USD and JPY."*
- *"Audit our active constraints against the current repo and capture a verified Handoff Studio checkpoint for Claude Code."*

---

## Local Validation & Quality Gates

Requires **Node.js >= 20.0.0** (zero `npm install` packages needed):

```bash
npm run lint          # Syntax check across plugins/, scripts/, and test/
npm run plugin:check  # Validate all 6 Agent Plugins 1.0 & Copilot Canvas gates
npm test              # Run store, loopback HTTP/SSE, dual-SDK, and ledger unit tests
npm run check         # Run lint + plugin:check + test
```

Verify live remote git tag/SHA consistency (Gate 5) after tagging a release:

```bash
node scripts/check-agent-plugin.mjs --live-ref v1.0.0 --live-sha <40-char-commit-sha>
```

---

## `github/awesome-copilot` External Plugin Metadata

```json
{
  "name": "xmemo",
  "source": {
    "source": "github",
    "repo": "yonro/xmemo-copilot",
    "path": "plugins/xmemo",
    "ref": "v1.0.0",
    "sha": "<40-char-commit-sha>"
  }
}
```

## License

Released under the [MIT License](./LICENSE).
