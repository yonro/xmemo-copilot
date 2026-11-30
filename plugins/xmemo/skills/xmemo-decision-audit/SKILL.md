---
name: xmemo-decision-audit
description: Turn evidence-backed design discussion into ADRs and constraints, then audit the active Copilot repository or pull request against them using the XMemo Project Canvas. Use for architecture review, plan convergence, drift detection, and evidence-gated decision tracking.
---

# XMemo Decision Audit

Use the Project view of `xmemo-workspace` to preserve decisions and constraints separately from temporary brainstorming.

## Record only settled evidence

Before creating or updating a record:

1. Separate proposed options from accepted decisions.
2. Record the rationale, status, and file/PR/test evidence references.
3. Use `kind: "decision"` for reversible or architectural choices.
4. Use `kind: "constraint"` for enforced guardrails.
5. Call `upsert_decision` and return the action receipt.

If XMemo recall is available and relevant, narrow reads may use `search_memory`, `read_memory`, or `explain_memory`. Use `remember` only for newly settled, user-approved durable knowledge; deduplicate before writing. Never save tentative brainstorms as established truth.

## Audit the repository

Pin selected records to the current Copilot turn, then inspect the active code, tests, workflow, and pull request evidence. Report:

- accepted records still satisfied;
- concrete drift with file references;
- missing or contradictory evidence;
- the smallest corrective next action.

Do not modify the repository during the audit unless the user separately requested implementation.

## Secret exclusion

Never put credentials, tokens, cookies, OAuth codes, private keys, customer data, internal traces, or secret-bearing URLs into decisions, constraints, references, handoff packets, local Canvas files, or XMemo memory. Replace sensitive values with a non-secret label and preserve only the verification fact.
