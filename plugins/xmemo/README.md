# XMemo Workspace & Cross-Agent Canvas

- Repository: https://github.com/yonro/xmemo-copilot
- Plugin path: `plugins/xmemo`
- Version: `1.0.0`

`plugins/xmemo` is a zero-dependency Agent Plugins 1.0 package whose primary product is an interactive GitHub Copilot Canvas workbench. It gives Copilot a native side-panel Canvas for project state, ADR decisions, TODO execution, engineering cost tracking, and evidence-backed cross-agent handoffs.

All Canvas views work locally with zero XMemo account. Optional XMemo OAuth MCP sync keeps selected state available to other authorized agents when the user explicitly asks to sync.

## Copilot-specific value

- **Project Workspace + ADR Board:** current task, exact next action, blockers, accepted/proposed/superseded decisions, constraints, evidence refs, "Pin to Copilot," and repository drift audit.
- **Interactive TODO Board:** Smart Focus, Kanban/list views, P0–P3 priority, blockers, due dates, status controls, and "Work in Copilot."
- **Engineering & AI Cost Ledger:** totals by currency, locale-neutral monthly/category/search filters, per-currency visual category bars, one-time vs recurring split, and local expense/subscription entry.
- **Cross-Agent Handoff Studio:** verified outcomes, open drift, one next action, branch/commit provenance, source/target agent, Markdown copy, Copilot resume, and optional XMemo sync.

The Canvas complements Copilot's built-in repository/session memory: it exposes structured reviewable artifacts and visual workflows instead of silently replacing the host's own memory.

## Install and open

Install the plugin from its marketplace entry or directly with Copilot CLI:

```bash
copilot plugin install yonro/xmemo-copilot:plugins/xmemo
```

Then ask Copilot:

```text
Open the XMemo Project Workspace for this repository and show the accepted ADRs.
```

```text
Open the XMemo TODO Board, focus blocked P0/P1 work, and help me choose the next task.
```

```text
Open the XMemo Ledger and summarize recurring AI and engineering subscriptions.
```

```text
Create an XMemo handoff checkpoint for Claude Code, including verified outcomes and the exact next action.
```

The Canvas type is `xmemo-workspace`. It accepts `initialTab` values `project`, `todos`, `ledger`, or `handoff` and a stable `projectSlug`/`repoSlug`.

## Standalone local mode

Local mode requires no network call:

- state is stored by stable workspace key, not transient Canvas `instanceId`;
- reopening, rehydrating, or using a new panel instance reloads the same workspace;
- files live under `${COPILOT_HOME:-~/.copilot}/extensions/xmemo-workspace/workspaces/`;
- local decisions, TODOs, ledger entries, and handoffs remain usable before any XMemo authentication.

The UI never renders user values through HTML strings. Browser mutations cross a token-protected loopback API, body sizes are bounded, and server state updates stream over SSE.

## Optional XMemo OAuth MCP sync

The plugin also defines `https://xmemo.dev/mcp` as a remote Streamable HTTP MCP server. When the user asks to sync, Copilot can use available `project`, `todo`, `ledger`, `memory_overview`, `recall_context`, `update_state`, or `record_event` operations and then call `hydrate_from_xmemo`.

Authentication uses the host's interactive OAuth flow; `mcp.json` contains no Authorization header, token, API key, or environment value. After installation, use **Customize > Installed > xmemo > Sign in** when prompted.

## Focused skills

- `xmemo-workspace-canvas`: open and drive Project, TODO, Ledger, and Handoff surfaces.
- `xmemo-cross-agent-handoff`: reconcile git evidence and resume work across agents.
- `xmemo-decision-audit`: convert settled reasoning into ADRs/constraints and audit repository drift.

## Privacy and safety

Do not place credentials, OAuth codes, cookies, private keys, customer data, sensitive identifiers, raw authorization traces, or secret-bearing URLs into Canvas state or XMemo memory. Store the verification fact, not the secret value.

Handoffs are evidence packets, not completion claims. The next agent must verify the branch, commit, tests, and artifacts before continuing. "Sync" is an explicit operation; local mode never performs a cloud write.

## Marketplace metadata

| Field | Value |
| --- | --- |
| Plugin name | `xmemo` |
| Version | `1.0.0` |
| Author | yonro (`https://github.com/yonro`) |
| Repository | `https://github.com/yonro/xmemo-copilot` |
| Plugin path | `plugins/xmemo` |
| Homepage | `https://github.com/yonro/xmemo-copilot#readme` |
| License | MIT |
| Keywords | `canvas`, `copilot-canvas`, `project-workspace`, `todo-board`, `handoff`, `adr`, `ledger`, `mcp`, `xmemo` |

For `github/awesome-copilot` submission, supply an immutable release tag `<immutable-ref>` (such as `v1.0.0`) and exact `<40-char-commit-sha>` matching that release commit.
