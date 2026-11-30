import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  WORKSPACE_TABS,
  WorkspaceInputError,
  WorkspaceStore,
  resolveWorkspaceKey,
} from "../plugins/xmemo/com.github.copilot/extensions/xmemo-workspace/store.mjs";
import { startCanvasServer } from "../plugins/xmemo/com.github.copilot/extensions/xmemo-workspace/server.mjs";
import {
  XMEMO_CANVAS_ID,
  startXMemoWorkspaceExtension,
} from "../plugins/xmemo/com.github.copilot/extensions/xmemo-workspace/extension-runtime.mjs";
import {
  buildCurrencyCategoryGroups,
  deriveLedgerMonthOptions,
  formatAmount,
} from "../plugins/xmemo/com.github.copilot/extensions/xmemo-workspace/ui/app.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionRoot = path.join(
  root,
  "plugins",
  "xmemo",
  "com.github.copilot",
  "extensions",
  "xmemo-workspace",
);
const uiDir = path.join(extensionRoot, "ui");

test("workspace store persists by stable workspace key across store and panel rehydration", async (t) => {
  const storageDir = await temporaryDirectory(t, "xmemo-canvas-store-");
  const now = () => new Date("2026-11-30T05:00:00.000Z");
  const store = new WorkspaceStore({ storageDir, now, idFactory: stableIdFactory() });
  const workspaceKey = resolveWorkspaceKey({ projectSlug: "Yonro / xmemo-copilot" });
  assert.equal(workspaceKey, "yonro-xmemo-copilot");

  await store.load(workspaceKey, {
    project: {
      displayName: "XMemo Copilot Plugin",
      repoSlug: "yonro/xmemo-copilot",
      gitBranch: "main",
    },
  });
  await store.updateWorkingState(workspaceKey, {
    currentTask: "Prepare standalone Copilot Canvas v1.0.0",
    nextAction: "Run the six marketplace gates",
    blockedReason: "",
    gitBranch: "main",
    gitCommit: "0123456789abcdef",
  });
  const decision = await store.upsertDecision(workspaceKey, {
    title: "Keep Canvas state local-first",
    kind: "decision",
    status: "accepted",
    rationale: "The Canvas remains useful without XMemo authentication.",
    refs: ["plugins/xmemo/README.md"],
  });
  await store.upsertDecision(workspaceKey, {
    id: decision.decision.id,
    title: decision.decision.title,
    kind: "decision",
    rationale: "Local mode is required before cloud hydration.",
  });
  const todo = await store.upsertTodo(workspaceKey, {
    title: "Verify Handoff Studio",
    status: "in_progress",
    priority: "P1",
    dueAt: "2026-12-01",
    linkedDecisionIds: [decision.decision.id],
  });
  const ledger = await store.addLedgerEntry(workspaceKey, {
    item: "Copilot model usage",
    amount: "19.99",
    currency: "USD",
    category: "AI",
    transactionType: "expense",
    recurring: true,
    cadence: "monthly",
  });
  const handoff = await store.recordHandoff(workspaceKey, {
    summary: "Canvas backend verified",
    verifiedOutcomes: ["Store persistence passed"],
    openRisksOrDrift: ["Preview still pending"],
    singleNextAction: "Render the four Canvas views",
    gitBranch: "main",
    gitCommit: "0123456789abcdef",
    sourceAgent: "GitHub Copilot",
    targetAgent: "Codex",
  });

  assert.equal(todo.todo.status, "in_progress");
  assert.equal(ledger.entry.currency, "USD");
  assert.equal(handoff.handoff.targetAgent, "Codex");

  const rehydrated = await new WorkspaceStore({ storageDir }).load(workspaceKey);
  assert.equal(rehydrated.workspaceKey, workspaceKey);
  assert.equal(rehydrated.workingState.nextAction, "Run the six marketplace gates");
  assert.equal(rehydrated.decisions[0].title, "Keep Canvas state local-first");
  assert.equal(rehydrated.decisions[0].status, "accepted");
  assert.equal(rehydrated.todos[0].linkedDecisionIds[0], decision.decision.id);
  assert.equal(rehydrated.ledgerEntries[0].recurring, true);
  assert.equal(rehydrated.handoffs[0].singleNextAction, "Render the four Canvas views");
  assert.equal((await fs.readdir(storageDir)).length, 1);
  await assert.rejects(
    store.addLedgerEntry(workspaceKey, { item: "Invalid", amount: "-1", currency: "USD" }),
    (error) => error instanceof WorkspaceInputError && error.code === "invalid_amount",
  );
  await assert.rejects(
    store.recordHandoff(workspaceKey, {
      summary: "Leaked auth example",
      verifiedOutcomes: ["Bearer synthetic-credential-value"],
      singleNextAction: "Remove secret",
      sourceAgent: "GitHub Copilot",
      targetAgent: "Codex",
    }),
    (error) => error instanceof WorkspaceInputError && error.code === "secret_material_rejected",
  );
});

test("workspace hydration merges raw and normalized XMemo project, TODO, ledger, and recall payloads", async (t) => {
  const store = new WorkspaceStore({
    storageDir: await temporaryDirectory(t, "xmemo-canvas-hydrate-"),
    now: () => new Date("2026-11-30T06:00:00.000Z"),
  });
  const result = await store.hydrateFromXmemo("yonro-xmemo-copilot", {
    source: "XMemo MCP",
    payload: {
      structuredContent: {
        project: {
          projectRef: "project:canvas",
          displayName: "XMemo Copilot Canvas",
          description: "Interactive Copilot workspace",
          lifecycle: "active",
        },
        columns: {
          inProgress: [
            {
              id: "todo-remote",
              title: "Audit workspace persistence",
              status: "in_progress",
              priority: "high",
              dueAt: "2026-12-02",
              blocked: true,
              project: "XMemo Copilot Canvas",
            },
          ],
        },
        recentTransactions: [
          {
            id: "ledger-remote",
            item: "AI model credits",
            amount: "42.50",
            currency: "USD",
            category: "AI",
            transactionType: "expense",
            recurring: true,
            transactionDate: "2026-11-29",
          },
        ],
        decisions: [
          {
            id: "adr-remote",
            title: "Use local-first Canvas state",
            status: "resolved",
            rationale: "Keeps the plugin useful without an account.",
          },
        ],
        memoryOverview: {
          total: 19,
          active: 17,
          generatedAt: "2026-11-30T05:55:00Z",
        },
        recall_context: {
          memories: [{ id: "mem-1" }, { id: "mem-2" }],
        },
      },
    },
  });

  const state = result.snapshot;
  assert.equal(state.sync.provenance, "xmemo");
  assert.equal(state.project.displayName, "XMemo Copilot Canvas");
  assert.equal(state.todos[0].priority, "P1");
  assert.equal(state.todos[0].status, "blocked");
  assert.equal(state.ledgerEntries[0].amount, "42.5");
  assert.equal(state.decisions[0].status, "accepted");
  assert.equal(state.sync.memoryOverview.active, 17);
  assert.equal(result.hydrated.todos, 1);
  assert.equal(result.hydrated.ledgerEntries, 1);
});

test("multi-currency Cost Ledger groups category bars per currency and derives locale-neutral months", () => {
  const entries = [
    {
      item: "Anthropic & OpenAI evaluation credits",
      amount: "142.80",
      currency: "USD",
      category: "AI usage",
      transactionType: "expense",
      transactionDate: "2026-04-18",
    },
    {
      item: "GitHub Actions macOS runners",
      amount: "84.00",
      currency: "USD",
      category: "CI & hosting",
      transactionType: "expense",
      transactionDate: "2026-04-16",
    },
    {
      item: "GitHub Copilot Pro+",
      amount: "39.00",
      currency: "USD",
      category: "AI tools",
      transactionType: "expense",
      transactionDate: "2026-03-28",
    },
    {
      item: "Figma design seats",
      amount: "12000",
      currency: "JPY",
      category: "Design",
      transactionType: "expense",
      transactionDate: "2026-04-12",
    },
    {
      item: "Sponsor reimbursement",
      amount: "200.00",
      currency: "USD",
      category: "Sponsorship",
      transactionType: "income",
      transactionDate: "2026-04-19",
    },
  ];

  const groups = buildCurrencyCategoryGroups(entries);
  assert.deepEqual(groups.map((group) => group.currency), ["USD", "JPY"]);

  const usdGroup = groups[0];
  assert.equal(usdGroup.formattedTotal, "$265.80");
  assert.deepEqual(
    usdGroup.categories.map((row) => ({
      category: row.category,
      formattedAmount: row.formattedAmount,
      widthPercent: row.widthPercent,
    })),
    [
      { category: "AI usage", formattedAmount: "$142.80", widthPercent: 100 },
      { category: "CI & hosting", formattedAmount: "$84.00", widthPercent: 59 },
      { category: "AI tools", formattedAmount: "$39.00", widthPercent: 27 },
    ],
  );

  const jpyGroup = groups[1];
  assert.equal(jpyGroup.formattedTotal, "¥12,000");
  assert.deepEqual(
    jpyGroup.categories.map((row) => ({
      category: row.category,
      formattedAmount: row.formattedAmount,
      widthPercent: row.widthPercent,
    })),
    [
      { category: "Design", formattedAmount: "¥12,000", widthPercent: 100 },
    ],
  );

  assert.equal(formatAmount(142.8, "USD"), "$142.80");
  assert.equal(formatAmount(12000, "JPY"), "¥12,000");

  const monthOptions = deriveLedgerMonthOptions(entries, new Date("2026-05-02T00:00:00.000Z"));
  assert.deepEqual(monthOptions, ["all", "2026-05", "2026-04", "2026-03"]);
});

test("loopback server streams state, validates token/body, mutates safely, and steers Copilot", async (t) => {
  const storageDir = await temporaryDirectory(t, "xmemo-canvas-server-");
  const store = new WorkspaceStore({ storageDir });
  const workspaceKey = "yonro-xmemo-copilot";
  await store.load(workspaceKey);
  await store.upsertDecision(workspaceKey, {
    id: "adr-1",
    title: "Local-first before cloud sync",
    status: "accepted",
  });
  const prompts = [];
  const session = {
    async send(message) {
      prompts.push(message.prompt);
      return { accepted: true };
    },
  };
  const canvasServer = await startCanvasServer({
    instanceId: "xmemo-test-instance",
    workspaceKey,
    store,
    session,
    uiDir,
  });
  t.after(() => canvasServer.close());

  const host = new URL(canvasServer.url).host;
  const address = canvasServer.server.address();
  assert.equal(address.address, "127.0.0.1");
  assert.match(host, /^127\.0\.0\.1:\d+$/);

  const page = await fetch(canvasServer.url);
  assert.equal(page.status, 200);
  const htmlText = await page.text();
  assert.match(htmlText, /XMemo Workspace/);
  assert.match(htmlText, /<select id="ledger-month-filter">/);
  assert.doesNotMatch(htmlText, /type="month"/);

  const appSource = await fetch(`http://${host}/app.js`).then((response) => response.text());
  assert.doesNotMatch(appSource, /innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML/);
  assert.doesNotMatch(appSource, /No additional detail\./);

  const unauthenticated = await fetch(`http://${host}/api/state`);
  assert.equal(unauthenticated.status, 401);
  const oversized = await fetch(`http://${host}/api/action`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-xmemo-canvas-token": canvasServer.token,
    },
    body: JSON.stringify({ action: "upsert_todo", input: { note: "x".repeat(70_000) } }),
  });
  assert.equal(oversized.status, 413);

  const eventController = new AbortController();
  const eventResponse = await fetch(`http://${host}/events?token=${encodeURIComponent(canvasServer.token)}`, {
    signal: eventController.signal,
  });
  assert.equal(eventResponse.status, 200);
  assert.match(eventResponse.headers.get("content-type"), /text\/event-stream/);
  const reader = eventResponse.body.getReader();
  const decoder = new TextDecoder();
  const firstEvent = await readSseState(reader, decoder);
  assert.equal(firstEvent.workspaceKey, workspaceKey);

  const xssTitle = '<img src=x onerror="globalThis.hacked=true">';
  const mutation = await fetch(`http://${host}/api/action`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-xmemo-canvas-token": canvasServer.token,
    },
    body: JSON.stringify({
      action: "upsert_todo",
      input: {
        title: xssTitle,
        status: "open",
        priority: "P1",
      },
    }),
  }).then((response) => response.json());
  assert.equal(mutation.result.todo.title, xssTitle);
  const secondEvent = await readSseState(reader, decoder);
  assert.equal(secondEvent.todos[0].title, xssTitle);

  const steer = await fetch(`http://${host}/api/steer`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-xmemo-canvas-token": canvasServer.token,
    },
    body: JSON.stringify({ intent: "pin_decision", payload: { id: "adr-1" } }),
  }).then((response) => response.json());
  assert.equal(steer.accepted, true);
  assert.match(prompts[0], /Local-first before cloud sync/);

  eventController.abort();
  await reader.cancel().catch(() => {});
});

test("XMemo Canvas opens, exposes all action schemas, handles mutations, and survives rehydration", async (t) => {
  const storageDir = await temporaryDirectory(t, "xmemo-canvas-runtime-");
  const sent = [];
  const session = {
    workspacePath: root,
    async log() {},
    async send(message) {
      sent.push(message.prompt);
      return { accepted: true };
    },
  };
  class FakeCanvasError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }
  const createCanvas = (options) => options;
  const runtime = await startXMemoWorkspaceExtension({
    CanvasError: FakeCanvasError,
    createCanvas,
    session,
    storageDir,
    uiDir,
    detectGit: async () => ({
      repoSlug: "yonro/xmemo-copilot",
      branch: "main",
      commit: "abcdef1234567890",
    }),
  });
  t.after(() => runtime.close());

  const canvas = runtime.canvasOptions;
  assert.equal(canvas.id, XMEMO_CANVAS_ID);
  assert.equal(canvas.actions.length, 9);
  assert.deepEqual(canvas.actions.map((action) => action.name), [
    "get_snapshot",
    "hydrate_from_xmemo",
    "update_working_state",
    "upsert_decision",
    "upsert_todo",
    "set_todo_status",
    "add_ledger_entry",
    "record_handoff",
    "switch_tab",
  ]);
  for (const action of canvas.actions) {
    assert.ok(action.inputSchema, action.name);
    assert.equal(typeof action.handler, "function", action.name);
    assert.equal(action.name.startsWith("canvas."), false, action.name);
  }
  assert.deepEqual(
    canvas.actions.find((action) => action.name === "switch_tab").inputSchema.properties.tab.enum,
    WORKSPACE_TABS,
  );

  const openResult = await canvas.open({
    instanceId: "runtime-a",
    input: {
      initialTab: "todos",
      projectSlug: "xmemo-copilot",
      projectName: "XMemo Copilot Canvas",
    },
  });
  assert.match(openResult.url, /^http:\/\/127\.0\.0\.1:\d+\//);

  const invoke = (name, input = {}) =>
    canvas.actions.find((action) => action.name === name).handler({
      instanceId: "runtime-a",
      input,
    });
  assert.equal((await invoke("get_snapshot")).state.activeTab, "todos");
  await invoke("update_working_state", {
    currentTask: "Canvas validation",
    nextAction: "Pass external gates",
  });
  await invoke("upsert_decision", {
    title: "Canvas is local-first",
    status: "accepted",
    rationale: "Verified without account",
  });
  const todoResult = await invoke("upsert_todo", {
    title: "Validate all actions",
    priority: "P0",
    status: "open",
  });
  await invoke("set_todo_status", { todoId: todoResult.todo.id, status: "completed" });
  await invoke("add_ledger_entry", {
    item: "AI credits",
    amount: 25,
    currency: "USD",
    recurring: true,
    transactionType: "expense",
  });
  await invoke("record_handoff", {
    summary: "All actions verified",
    verifiedOutcomes: ["Canvas actions passed"],
    openRisksOrDrift: [],
    singleNextAction: "Capture previews",
    sourceAgent: "GitHub Copilot",
    targetAgent: "Claude Code",
    gitBranch: "main",
    gitCommit: "abcdef1234567890",
  });
  await invoke("switch_tab", { tab: "handoff" });
  await invoke("hydrate_from_xmemo", {
    source: "XMemo MCP",
    payload: {
      project: { displayName: "XMemo Copilot Canvas" },
      columns: { open: [{ id: "remote-todo", title: "Reconcile remote TODO", status: "open" }] },
    },
  });
  const finalSnapshot = await invoke("get_snapshot");
  assert.equal(finalSnapshot.state.activeTab, "handoff");
  assert.equal(finalSnapshot.state.todos.length, 2);
  assert.equal(finalSnapshot.state.ledgerEntries.length, 1);
  assert.equal(finalSnapshot.state.handoffs.length, 1);

  await assert.rejects(
    canvas.actions.find((action) => action.name === "get_snapshot").handler({
      instanceId: "missing-instance",
      input: {},
    }),
    (error) => error instanceof FakeCanvasError && error.code === "instance_not_found",
  );
  await assert.rejects(
    invoke("upsert_todo", { title: "" }),
    (error) => error instanceof FakeCanvasError && error.code === "invalid_input",
  );

  await canvas.onClose({ instanceId: "runtime-a" });
  const reopened = await canvas.open({
    instanceId: "runtime-b",
    input: { projectSlug: "xmemo-copilot", initialTab: "project" },
  });
  assert.match(reopened.url, /^http:\/\/127\.0\.0\.1:\d+\//);
  const rehydrated = await canvas.actions.find((action) => action.name === "get_snapshot").handler({
    instanceId: "runtime-b",
    input: {},
  });
  assert.equal(rehydrated.state.decisions[0].title, "Canvas is local-first");
  assert.equal(rehydrated.state.todos.length, 2);
  await canvas.onClose({ instanceId: "runtime-b" });
  assert.equal(sent.length, 0);
});

function stableIdFactory() {
  let counter = 0;
  return () => `generated-${++counter}`;
}

async function temporaryDirectory(t, prefix) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

async function readSseState(reader, decoder) {
  let buffer = "";
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const boundary = buffer.indexOf("\n\n");
    if (boundary === -1) continue;
    const event = buffer.slice(0, boundary);
    const dataLine = event.split("\n").find((line) => line.startsWith("data: "));
    if (dataLine) return JSON.parse(dataLine.slice(6));
  }
  throw new Error("Timed out waiting for Canvas SSE state.");
}
