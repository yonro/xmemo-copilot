---
name: xmemo-workspace-canvas
description: Open and drive XMemo's interactive Copilot Canvas for project decisions, TODOs, cost ledgers, and cross-agent handoffs. Use when the user benefits from a persistent side-panel workbench, visual filters, or structured local state; hydrate from XMemo MCP only when cloud sync is explicitly useful.
---

# XMemo Workspace Canvas

Use the `xmemo-workspace` Canvas as the primary visual workbench for this plugin. Its local state is durable by project or repository and works without an XMemo account.

## Open the right view

Open one instance with a stable project identity:

```text
open_canvas({
  canvasId: "xmemo-workspace",
  instanceId: "xmemo-<project-or-repo>",
  input: {
    initialTab: "project",
    projectSlug: "<stable-project-slug>",
    repoSlug: "<owner/repo>"
  }
})
```

Set `initialTab` to:

- `project` for active working state, ADR decisions, and constraints.
- `todos` for Smart Focus, Kanban, priority, blockers, and due dates.
- `ledger` for monthly engineering/AI cost, category bars, and subscriptions.
- `handoff` for verified cross-agent checkpoints and resume packets.

Use `switch_tab` to focus a surface already open. Do not key continuity by `instanceId`; the Canvas persists by `workspaceKey`, `projectSlug`, or detected git repository.

## Drive the Canvas

The Canvas exposes:

- `get_snapshot`
- `hydrate_from_xmemo`
- `update_working_state`
- `upsert_decision`
- `upsert_todo`
- `set_todo_status`
- `add_ledger_entry`
- `record_handoff`
- `switch_tab`

Return concrete receipts from action results. Never claim a Canvas write succeeded without the action response.

## Local first, optional cloud sync

All four views can be used immediately and persist under the Copilot user's extension data. Do not require sign-in for local work.

Only when the user asks to sync, use available XMemo tools such as `project`, `todo`, `ledger`, `memory_overview`, or `recall_context`. Normalize the returned structured payload, then call `hydrate_from_xmemo` so the Canvas records XMemo provenance and merges records by stable IDs. If a requested tool is unavailable, keep the local artifact and report the unavailable operation.

The MCP endpoint is `https://xmemo.dev/mcp`. Authentication uses the host's OAuth browser sign-in; never place tokens, API keys, cookies, or OAuth codes in Canvas actions, local records, prompts, or chat.
