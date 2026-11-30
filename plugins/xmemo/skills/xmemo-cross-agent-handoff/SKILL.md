---
name: xmemo-cross-agent-handoff
description: Create and resume verified cross-agent handoffs in GitHub Copilot using the XMemo Handoff Studio, reconciled git state, evidence-backed outcomes, explicit drift, and one executable next action. Use for moving work among GitHub Copilot, Claude Code, Codex, ChatGPT, and Cursor.
---

# XMemo Cross-Agent Handoff

Treat another agent's completion statement as a claim until it is backed by current artifacts, tests, git state, or deployment evidence.

## Build a checkpoint

1. Verify the repository, branch, and exact commit with read-only git commands.
2. Separate verified outcomes from open risks, stale assumptions, and unfinished work.
3. Produce one directly executable `singleNextAction`.
4. Identify the source and target agent.
5. Call `record_handoff` on the open `xmemo-workspace` Canvas.

Required checkpoint fields:

- `summary`
- `verifiedOutcomes`
- `openRisksOrDrift`
- `singleNextAction`
- `gitBranch`
- `gitCommit`
- `sourceAgent`
- `targetAgent`

Do not include raw traces, credentials, OAuth codes, private tokens, customer data, or entire transcripts.

## Resume safely

Open the `handoff` tab, inspect the packet, and verify its branch/commit against the current repository. If the commit is absent, the tree has drifted, or evidence is stale, update `openRisksOrDrift` before continuing. Use "Resume in Copilot" to inject the reconciled packet into the active turn.

## Optional XMemo sync

Local handoffs work without an account. On explicit sync approval, use the available `update_state` and `record_event` tools to persist the resumable state and handoff milestone, and associate an exact project only when the user authorized that scope. Call `record_handoff` again with source `XMemo MCP` only after the tool call succeeds.

Never simulate a successful sync or external write.
