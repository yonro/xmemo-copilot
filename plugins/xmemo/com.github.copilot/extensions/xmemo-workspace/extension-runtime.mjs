import { execFileSync } from "node:child_process";

import { startCanvasServer } from "./server.mjs";
import {
    LEDGER_TYPES,
    TODO_PRIORITIES,
    TODO_STATUSES,
    WORKSPACE_TABS,
    WorkspaceInputError,
    WorkspaceStore,
    resolveWorkspaceKey,
    resolveWorkspaceStorageDir,
} from "./store.mjs";

export const XMEMO_CANVAS_ID = "xmemo-workspace";

export async function startXMemoWorkspaceExtension({
    joinSession,
    createCanvas,
    CanvasError,
    session: providedSession,
    env = process.env,
    storageDir = resolveWorkspaceStorageDir({ env }),
    store = new WorkspaceStore({ storageDir }),
    detectGit = detectGitContext,
    uiDir,
} = {}) {
    if (typeof createCanvas !== "function" || typeof CanvasError !== "function") {
        throw new TypeError("Canvas SDK createCanvas and CanvasError are required.");
    }
    let session = providedSession;
    const instances = new Map();
    const canvasOptions = buildCanvasOptions({
        createCanvas,
        CanvasError,
        store,
        instances,
        detectGit,
        env,
        uiDir,
        getSession: () => session,
    });
    const canvas = createCanvas(canvasOptions);
    if (!session) {
        if (typeof joinSession !== "function") {
            throw new TypeError("joinSession is required when no session is provided.");
        }
        session = await joinSession({ canvases: { definitions: [canvas] } });
    }
    return {
        session,
        canvas,
        canvasOptions,
        instances,
        store,
        close: async () => {
            await Promise.all([...instances.values()].map((entry) => entry.server.close()));
            instances.clear();
        },
    };
}

export function buildCanvasOptions({
    createCanvas,
    CanvasError,
    store,
    instances,
    detectGit,
    env,
    uiDir,
    getSession,
}) {
    const instanceFor = (ctx) => {
        const instance = instances.get(ctx.instanceId);
        if (!instance) {
            throw new CanvasError(
                "instance_not_found",
                `XMemo workspace instance ${ctx.instanceId} is not open.`,
            );
        }
        return instance;
    };
    const execute = async (ctx, operation) => {
        const instance = instanceFor(ctx);
        try {
            const requestedKey = ctx.input?.workspaceKey;
            if (requestedKey && requestedKey !== instance.workspaceKey) {
                throw new WorkspaceInputError(
                    "workspace_mismatch",
                    "Canvas action cannot target a different workspace.",
                );
            }
            const result = await operation(instance, ctx.input ?? {});
            await instance.server.publish();
            return withoutSnapshot(result);
        } catch (error) {
            if (error instanceof CanvasError) throw error;
            if (error instanceof WorkspaceInputError) {
                throw new CanvasError(error.code, error.message);
            }
            throw error;
        }
    };

    return {
        id: XMEMO_CANVAS_ID,
        displayName: "XMemo Workspace",
        description: "Manage project decisions, TODOs, engineering ledger, and verified cross-agent handoffs in an interactive local-first Canvas.",
        inputSchema: {
            type: "object",
            properties: {
                initialTab: {
                    type: "string",
                    enum: WORKSPACE_TABS,
                    description: "View to open first.",
                },
                workspaceKey: {
                    type: "string",
                    maxLength: 160,
                    description: "Stable workspace identifier. Prefer projectSlug or repoSlug when possible.",
                },
                projectSlug: {
                    type: "string",
                    maxLength: 160,
                    description: "Stable project slug used for durable local state.",
                },
                projectName: {
                    type: "string",
                    maxLength: 180,
                    description: "Human-readable project name.",
                },
                repoSlug: {
                    type: "string",
                    pattern: "^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$",
                    description: "owner/repo. The current git repository is auto-detected when omitted.",
                },
                gitBranch: {
                    type: "string",
                    maxLength: 180,
                    description: "Current branch, detected from git when omitted.",
                },
                gitCommit: {
                    type: "string",
                    maxLength: 64,
                    description: "Current commit, detected from git when omitted.",
                },
            },
            additionalProperties: false,
        },
        actions: [
            {
                name: "get_snapshot",
                description: "Return the current durable workspace snapshot without changing it.",
                inputSchema: objectSchema({
                    workspaceKey: { type: "string", maxLength: 160 },
                }),
                handler: async (ctx) => execute(ctx, (instance) =>
                    store.snapshot(instance.workspaceKey).then((state) => ({
                        workspaceKey: instance.workspaceKey,
                        state,
                    }))),
            },
            {
                name: "hydrate_from_xmemo",
                description: "Merge normalized or raw XMemo project, todo, ledger, memory_overview, or recall_context payloads into the local workspace and mark XMemo sync provenance.",
                inputSchema: objectSchema({
                    workspaceKey: { type: "string", maxLength: 160 },
                    source: { type: "string", maxLength: 120 },
                    payload: {},
                }, ["payload"]),
                handler: async (ctx) => execute(
                    ctx,
                    (instance, input) => store.hydrateFromXmemo(instance.workspaceKey, input),
                ),
            },
            {
                name: "update_working_state",
                description: "Update the current task, exact next action, blocker, branch, or commit for this workspace.",
                inputSchema: objectSchema({
                    workspaceKey: { type: "string", maxLength: 160 },
                    currentTask: { type: "string", maxLength: 500 },
                    nextAction: { type: "string", maxLength: 500 },
                    blockedReason: { type: "string", maxLength: 700 },
                    gitBranch: { type: "string", maxLength: 180 },
                    gitCommit: { type: "string", maxLength: 64 },
                }),
                handler: async (ctx) => execute(
                    ctx,
                    (instance, input) => store.updateWorkingState(instance.workspaceKey, input),
                ),
            },
            {
                name: "upsert_decision",
                description: "Create or update an ADR decision or durable project constraint.",
                inputSchema: objectSchema({
                    workspaceKey: { type: "string", maxLength: 160 },
                    id: { type: "string", maxLength: 128 },
                    kind: { type: "string", enum: ["decision", "constraint"] },
                    title: { type: "string", maxLength: 240 },
                    status: { type: "string", maxLength: 40 },
                    rationale: { type: "string", maxLength: 2400 },
                    refs: stringArraySchema(500),
                    tags: stringArraySchema(80),
                    source: { type: "string", maxLength: 80 },
                }, ["title"]),
                handler: async (ctx) => execute(
                    ctx,
                    (instance, input) => store.upsertDecision(instance.workspaceKey, input),
                ),
            },
            {
                name: "upsert_todo",
                description: "Create or update one TODO with status, priority, due date, tags, and linked decisions.",
                inputSchema: objectSchema({
                    workspaceKey: { type: "string", maxLength: 160 },
                    id: { type: "string", maxLength: 128 },
                    title: { type: "string", maxLength: 300 },
                    description: { type: "string", maxLength: 1600 },
                    status: { type: "string", enum: TODO_STATUSES },
                    priority: { type: "string", enum: TODO_PRIORITIES },
                    dueAt: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
                    tags: stringArraySchema(80),
                    project: { type: "string", maxLength: 180 },
                    blockedReason: { type: "string", maxLength: 700 },
                    linkedDecisionIds: stringArraySchema(128),
                    source: { type: "string", maxLength: 80 },
                }, ["title"]),
                handler: async (ctx) => execute(
                    ctx,
                    (instance, input) => store.upsertTodo(instance.workspaceKey, input),
                ),
            },
            {
                name: "set_todo_status",
                description: "Set one TODO to open, in_progress, blocked, or completed.",
                inputSchema: objectSchema({
                    workspaceKey: { type: "string", maxLength: 160 },
                    todoId: { type: "string", maxLength: 128 },
                    status: { type: "string", enum: TODO_STATUSES },
                }, ["todoId", "status"]),
                handler: async (ctx) => execute(
                    ctx,
                    (instance, input) => store.setTodoStatus(instance.workspaceKey, input),
                ),
            },
            {
                name: "add_ledger_entry",
                description: "Add or update a local engineering, AI, or subscription cost ledger entry.",
                inputSchema: objectSchema({
                    workspaceKey: { type: "string", maxLength: 160 },
                    id: { type: "string", maxLength: 128 },
                    item: { type: "string", maxLength: 300 },
                    amount: { oneOf: [{ type: "number", exclusiveMinimum: 0 }, { type: "string", pattern: "^(?:0|[1-9]\\d*)(?:\\.\\d+)?$" }] },
                    currency: { type: "string", maxLength: 12 },
                    category: { type: "string", maxLength: 120 },
                    transactionType: { type: "string", enum: LEDGER_TYPES },
                    transactionDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
                    recurring: { type: "boolean" },
                    cadence: { type: "string", maxLength: 80 },
                    merchant: { type: "string", maxLength: 180 },
                    paymentMethod: { type: "string", maxLength: 120 },
                    note: { type: "string", maxLength: 1600 },
                    project: { type: "string", maxLength: 180 },
                    source: { type: "string", maxLength: 80 },
                }, ["item", "amount"]),
                handler: async (ctx) => execute(
                    ctx,
                    (instance, input) => store.addLedgerEntry(instance.workspaceKey, input),
                ),
            },
            {
                name: "record_handoff",
                description: "Create or update a verified cross-agent handoff checkpoint in the local workspace.",
                inputSchema: objectSchema({
                    workspaceKey: { type: "string", maxLength: 160 },
                    id: { type: "string", maxLength: 128 },
                    summary: { type: "string", maxLength: 1600 },
                    verifiedOutcomes: stringArraySchema(900),
                    openRisksOrDrift: stringArraySchema(900),
                    singleNextAction: { type: "string", maxLength: 700 },
                    gitBranch: { type: "string", maxLength: 180 },
                    gitCommit: { type: "string", maxLength: 64 },
                    sourceAgent: { type: "string", enum: ["GitHub Copilot", "Claude Code", "Codex", "ChatGPT", "Cursor"] },
                    targetAgent: { type: "string", enum: ["GitHub Copilot", "Claude Code", "Codex", "ChatGPT", "Cursor", "Next agent"] },
                    source: { type: "string", maxLength: 80 },
                }, ["summary", "singleNextAction"]),
                handler: async (ctx) => execute(
                    ctx,
                    (instance, input) => store.recordHandoff(instance.workspaceKey, input),
                ),
            },
            {
                name: "switch_tab",
                description: "Switch the open Canvas to the Project, TODO, Ledger, or Handoff view.",
                inputSchema: objectSchema({
                    workspaceKey: { type: "string", maxLength: 160 },
                    tab: { type: "string", enum: WORKSPACE_TABS },
                }, ["tab"]),
                handler: async (ctx) => execute(
                    ctx,
                    (instance, input) => store.switchTab(instance.workspaceKey, input),
                ),
            },
        ],
        open: async (ctx) => {
            const current = instances.get(ctx.instanceId);
            if (current) return { title: current.title, url: current.server.url };
            const input = ctx.input ?? {};
            const git = await detectGit({
                workspacePath: getSession()?.workspacePath,
                env,
                cwd: env.PWD || process.cwd(),
            });
            const workspaceKey = resolveWorkspaceKey(input, input.repoSlug || git.repoSlug);
            const seed = {
                displayName: input.projectName,
                repoSlug: input.repoSlug || git.repoSlug,
                gitBranch: input.gitBranch || git.branch,
                gitCommit: input.gitCommit || git.commit,
                project: {
                    displayName: input.projectName,
                    repoSlug: input.repoSlug || git.repoSlug,
                    gitBranch: input.gitBranch || git.branch,
                    gitCommit: input.gitCommit || git.commit,
                },
            };
            let state = await store.load(workspaceKey, seed);
            const detectedProject = {
                ...(input.projectName ? { displayName: input.projectName } : {}),
                ...(seed.repoSlug ? { repoSlug: seed.repoSlug } : {}),
                ...(seed.gitBranch ? { gitBranch: seed.gitBranch } : {}),
                ...(seed.gitCommit ? { gitCommit: seed.gitCommit } : {}),
            };
            if (Object.keys(detectedProject).length) {
                const update = await store.updateProjectContext(workspaceKey, detectedProject);
                state = update.snapshot;
            }
            const title = `${state.project.displayName} · XMemo Workspace`;
            if (input.initialTab) await store.switchTab(workspaceKey, { tab: input.initialTab });
            const server = await startCanvasServer({
                instanceId: ctx.instanceId,
                workspaceKey,
                initialTab: input.initialTab,
                store,
                session: getSession(),
                uiDir,
                onError: (error) => getSession()?.log?.(
                    `XMemo Canvas request failed: ${error.message}`,
                    { level: "error", ephemeral: true },
                ),
            });
            instances.set(ctx.instanceId, { workspaceKey, server, title });
            await getSession()?.log?.(`XMemo Workspace opened for ${workspaceKey}.`, {
                level: "info",
                ephemeral: true,
            });
            return { title, url: server.url };
        },
        onClose: async (ctx) => {
            const instance = instances.get(ctx.instanceId);
            if (!instance) return;
            instances.delete(ctx.instanceId);
            await instance.server.close();
        },
    };
}

export function detectGitContext({
    workspacePath,
    cwd = process.cwd(),
} = {}) {
    const root = workspacePath || cwd;
    const runGit = (args) => {
        try {
            return execFileSync("git", ["-C", root, ...args], {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
                timeout: 3000,
            }).trim();
        } catch {
            return "";
        }
    };
    return {
        repoSlug: parseRepoSlug(runGit(["config", "--get", "remote.origin.url"])),
        branch: runGit(["branch", "--show-current"]),
        commit: runGit(["rev-parse", "HEAD"]),
    };
}

function parseRepoSlug(remote) {
    if (!remote) return "";
    const match = remote.match(/github\.com[/:]([^/\s:]+)\/([^/\s]+?)(?:\.git)?$/i);
    return match ? `${match[1]}/${match[2]}` : "";
}

function objectSchema(properties, required = []) {
    return {
        type: "object",
        properties,
        ...(required.length ? { required } : {}),
        additionalProperties: false,
    };
}

function stringArraySchema(maxLength) {
    return {
        type: "array",
        items: { type: "string", maxLength },
        maxItems: 40,
    };
}

function withoutSnapshot(result) {
    if (!result || typeof result !== "object") return result;
    const { snapshot: _snapshot, ...rest } = result;
    return rest;
}
