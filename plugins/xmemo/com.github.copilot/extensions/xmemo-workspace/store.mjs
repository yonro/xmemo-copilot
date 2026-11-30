import { randomUUID } from "node:crypto";
import {
    mkdir,
    readFile,
    rename,
    rm,
    writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export const WORKSPACE_SCHEMA_VERSION = "xmemo-workspace-v1";
export const WORKSPACE_TABS = ["project", "todos", "ledger", "handoff"];
export const TODO_STATUSES = ["open", "in_progress", "blocked", "completed"];
export const TODO_PRIORITIES = ["P0", "P1", "P2", "P3"];
export const LEDGER_TYPES = ["expense", "income", "refund", "transfer"];

export class WorkspaceInputError extends Error {
    constructor(code, message) {
        super(message);
        this.name = "WorkspaceInputError";
        this.code = code;
    }
}

export function resolveWorkspaceStorageDir({
    env = process.env,
    home = homedir(),
} = {}) {
    const copilotHome = env.COPILOT_HOME || path.join(home, ".copilot");
    return path.join(copilotHome, "extensions", "xmemo-workspace", "workspaces");
}

export function safeWorkspaceKey(value) {
    const normalized = String(value ?? "")
        .normalize("NFKD")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 64);
    return normalized || "default";
}

export function resolveWorkspaceKey(input = {}, repoSlug = "") {
    const candidate =
        input.workspaceKey ??
        input.projectSlug ??
        input.repoSlug ??
        repoSlug ??
        "default";
    return safeWorkspaceKey(candidate);
}

export function createWorkspaceState(workspaceKey, seed = {}, now = new Date()) {
    const timestamp = isoNow(now);
    const projectSeed = asRecord(seed.project);
    const repoSlug = text(seed.repoSlug ?? projectSeed?.repoSlug, 240, "");
    const gitBranch = text(seed.gitBranch ?? projectSeed?.gitBranch, 180, "");
    const gitCommit = text(seed.gitCommit ?? projectSeed?.gitCommit, 64, "");
    const displayName = text(
        projectSeed?.displayName ?? seed.displayName,
        180,
        workspaceKey === "default" ? "Default workspace" : humanizeSlug(workspaceKey),
    );
    return {
        schemaVersion: WORKSPACE_SCHEMA_VERSION,
        workspaceKey: safeWorkspaceKey(workspaceKey),
        revision: 0,
        updatedAt: timestamp,
        activeTab: "project",
        project: {
            displayName,
            projectId: text(projectSeed?.projectId ?? projectSeed?.projectRef, 180, ""),
            description: text(projectSeed?.description, 1200, ""),
            lifecycle: text(projectSeed?.lifecycle, 40, "active"),
            repoSlug,
            gitBranch,
            gitCommit,
        },
        sync: {
            provenance: "local",
            source: "Local Artifact",
            lastSyncedAt: null,
            sources: [],
            memoryOverview: null,
        },
        workingState: {
            currentTask: text(seed.currentTask, 500, ""),
            nextAction: text(seed.nextAction, 500, ""),
            blockedReason: text(seed.blockedReason, 500, ""),
            updatedAt: timestamp,
        },
        decisions: [],
        constraints: [],
        todos: [],
        ledgerEntries: [],
        handoffs: [],
    };
}

export class WorkspaceStore {
    #cache = new Map();
    #queues = new Map();

    constructor({
        storageDir = resolveWorkspaceStorageDir(),
        now = () => new Date(),
        idFactory = () => randomUUID(),
    } = {}) {
        this.storageDir = storageDir;
        this.now = now;
        this.idFactory = idFactory;
    }

    fileFor(workspaceKey) {
        return path.join(this.storageDir, `${safeWorkspaceKey(workspaceKey)}.json`);
    }

    async load(workspaceKey, seed = {}) {
        const key = safeWorkspaceKey(workspaceKey);
        const file = this.fileFor(key);
        try {
            const persisted = JSON.parse(await readFile(file, "utf8"));
            const state = normalizePersistedState(persisted, key, seed, this.now());
            this.#cache.set(key, state);
            return clone(state);
        } catch (error) {
            if (error?.code !== "ENOENT") {
                if (error instanceof SyntaxError) {
                    throw new WorkspaceInputError(
                        "workspace_corrupt",
                        `Stored workspace ${key} is not valid JSON.`,
                    );
                }
                throw error;
            }
            const state = createWorkspaceState(key, seed, this.now());
            await this.#persist(key, state);
            return clone(state);
        }
    }

    async snapshot(workspaceKey, seed = {}) {
        const key = safeWorkspaceKey(workspaceKey);
        const cached = this.#cache.get(key);
        return cached ? clone(cached) : await this.load(key, seed);
    }

    async updateWorkingState(workspaceKey, input = {}) {
        assertNoSecretMaterial(input);
        return await this.#mutate(workspaceKey, (state) => {
            const next = state.workingState;
            for (const field of ["currentTask", "nextAction", "blockedReason"]) {
                if (Object.hasOwn(input, field)) {
                    next[field] = text(input[field], field === "blockedReason" ? 700 : 500, "");
                }
            }
            if (Object.hasOwn(input, "gitBranch")) {
                state.project.gitBranch = text(input.gitBranch, 180, "");
            }
            if (Object.hasOwn(input, "gitCommit")) {
                state.project.gitCommit = text(input.gitCommit, 64, "");
            }
            next.updatedAt = isoNow(this.now());
            return {
                workspaceKey: state.workspaceKey,
                workingState: clone(next),
                project: clone(state.project),
            };
        });
    }

    async upsertDecision(workspaceKey, input = {}) {
        assertNoSecretMaterial(input);
        return await this.#mutate(workspaceKey, (state) => {
            const kind = enumValue(input.kind, ["decision", "constraint"], "decision");
            const title = requiredText(input.title, 240, "decision title");
            const collection = kind === "constraint" ? state.constraints : state.decisions;
            const id = input.id ? text(input.id, 128, "") : this.idFactory();
            const current = collection.find((item) => item.id === id);
            const item = {
                id,
                kind,
                title,
                status: enumValue(
                    input.status,
                    kind === "constraint"
                        ? ["active", "waived", "superseded"]
                        : ["proposed", "accepted", "superseded"],
                    current?.status ?? (kind === "constraint" ? "active" : "proposed"),
                ),
                rationale: text(input.rationale, 2400, current?.rationale ?? ""),
                refs: stringArray(input.refs, 20, 500, current?.refs ?? []),
                tags: stringArray(input.tags, 12, 80, current?.tags ?? []),
                source: text(input.source, 80, current?.source ?? "Local Artifact"),
                createdAt: current?.createdAt ?? isoNow(this.now()),
                updatedAt: isoNow(this.now()),
            };
            upsertById(collection, item);
            return { workspaceKey: state.workspaceKey, [kind]: clone(item) };
        });
    }

    async upsertTodo(workspaceKey, input = {}) {
        assertNoSecretMaterial(input);
        return await this.#mutate(workspaceKey, (state) => {
            const id = input.id ? text(input.id, 128, "") : this.idFactory();
            const current = state.todos.find((item) => item.id === id);
            const item = normalizeTodo({
                ...current,
                ...input,
                id,
                title: requiredText(input.title ?? current?.title, 300, "todo title"),
                createdAt: current?.createdAt,
            }, this.now());
            upsertById(state.todos, item);
            return { workspaceKey: state.workspaceKey, todo: clone(item) };
        });
    }

    async setTodoStatus(workspaceKey, input = {}) {
        assertNoSecretMaterial(input);
        return await this.#mutate(workspaceKey, (state) => {
            const todoId = requiredText(input.todoId, 128, "todoId");
            const todo = state.todos.find((item) => item.id === todoId);
            if (!todo) {
                throw new WorkspaceInputError("todo_not_found", `TODO ${todoId} was not found.`);
            }
            todo.status = enumValue(input.status, TODO_STATUSES, todo.status);
            todo.updatedAt = isoNow(this.now());
            return { workspaceKey: state.workspaceKey, todo: clone(todo) };
        });
    }

    async addLedgerEntry(workspaceKey, input = {}) {
        assertNoSecretMaterial(input);
        return await this.#mutate(workspaceKey, (state) => {
            const amount = decimal(input.amount, "amount");
            if (amount <= 0) {
                throw new WorkspaceInputError("invalid_amount", "Ledger amount must be greater than zero.");
            }
            const item = normalizeLedgerEntry({
                ...input,
                id: input.id || this.idFactory(),
                amount: amount.toString(),
            }, this.now());
            upsertById(state.ledgerEntries, item);
            return { workspaceKey: state.workspaceKey, entry: clone(item) };
        });
    }

    async recordHandoff(workspaceKey, input = {}) {
        assertNoSecretMaterial(input);
        return await this.#mutate(workspaceKey, (state) => {
            const current = input.id
                ? state.handoffs.find((handoff) => handoff.id === input.id)
                : null;
            const item = {
                id: input.id ? text(input.id, 128, "") : this.idFactory(),
                summary: requiredText(input.summary, 1600, "handoff summary"),
                verifiedOutcomes: stringArray(input.verifiedOutcomes, 40, 900),
                openRisksOrDrift: stringArray(input.openRisksOrDrift, 40, 900),
                singleNextAction: requiredText(input.singleNextAction, 700, "singleNextAction"),
                gitBranch: text(input.gitBranch ?? state.project.gitBranch, 180, ""),
                gitCommit: text(input.gitCommit ?? state.project.gitCommit, 64, ""),
                sourceAgent: enumAgent(input.sourceAgent, "GitHub Copilot"),
                targetAgent: enumAgent(input.targetAgent, "Next agent"),
                source: text(input.source, 80, "Local Artifact"),
                createdAt: current?.createdAt ?? isoNow(this.now()),
                updatedAt: isoNow(this.now()),
                syncedAt: current?.syncedAt ?? null,
            };
            upsertById(state.handoffs, item);
            state.handoffs.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
            return { workspaceKey: state.workspaceKey, handoff: clone(item) };
        });
    }

    async switchTab(workspaceKey, input = {}) {
        assertNoSecretMaterial(input);
        return await this.#mutate(workspaceKey, (state) => {
            state.activeTab = enumValue(input.tab, WORKSPACE_TABS, state.activeTab);
            return { workspaceKey: state.workspaceKey, tab: state.activeTab };
        });
    }

    async updateProjectContext(workspaceKey, input = {}) {
        assertNoSecretMaterial(input);
        return await this.#mutate(workspaceKey, (state) => {
            if (Object.hasOwn(input, "displayName")) {
                state.project.displayName = requiredText(input.displayName, 180, "displayName");
            }
            if (Object.hasOwn(input, "description")) {
                state.project.description = text(input.description, 1200, "");
            }
            for (const field of ["projectId", "lifecycle", "repoSlug", "gitBranch", "gitCommit"]) {
                if (Object.hasOwn(input, field)) {
                    state.project[field] = text(input[field], field === "gitCommit" ? 64 : 240, "");
                }
            }
            return { workspaceKey: state.workspaceKey, project: clone(state.project) };
        });
    }

    async hydrateFromXmemo(workspaceKey, input = {}) {
        assertNoSecretMaterial(input);
        const payload = parsePayload(input.payload ?? input.data ?? input);
        return await this.#mutate(workspaceKey, (state) => {
            const source = text(input.source, 120, "XMemo MCP");
            const root = asRecord(payload) ?? {};
            const hydrated = { project: 0, todos: 0, ledgerEntries: 0, decisions: 0, constraints: 0, memories: 0 };

            const projectPayload = findRecord(
                root.project,
                root.projectWorkspace,
                root.workspace,
                root.surface === "project-workspace" ? root : null,
            );
            if (projectPayload) {
                const projectData =
                    asRecord(projectPayload.data) ??
                    asRecord(projectPayload.project) ??
                    projectPayload;
                const displayName = firstText(
                    projectData.displayName,
                    projectData.name,
                    projectData.title,
                );
                if (displayName) state.project.displayName = text(displayName, 180, displayName);
                state.project.projectId = firstText(
                    projectData.projectId,
                    projectData.projectRef,
                    projectData.id,
                    state.project.projectId,
                );
                state.project.description = text(
                    projectData.description ?? state.project.description,
                    1200,
                    "",
                );
                state.project.lifecycle = text(
                    projectData.lifecycle ?? state.project.lifecycle,
                    40,
                    "active",
                );
                hydrated.project = 1;
            }

            for (const todo of collectTodoPayloads(root)) {
                const normalized = normalizeTodo({
                    ...todo,
                    source,
                }, this.now());
                if (!normalized.id || !normalized.title) continue;
                upsertById(state.todos, normalized);
                hydrated.todos += 1;
            }

            for (const entry of collectLedgerPayloads(root)) {
                const normalized = normalizeLedgerEntry({
                    ...entry,
                    source,
                }, this.now(), { allowMissingAmount: true });
                if (!normalized.id || !normalized.item) continue;
                upsertById(state.ledgerEntries, normalized);
                hydrated.ledgerEntries += 1;
            }

            const decisionCandidates = mergeArrays(
                root.decisions,
                root.constraints,
                asRecord(root.project)?.decisions,
                asRecord(root.project)?.constraints,
                asRecord(root.initialTabPage?.page)?.data?.items,
            );
            for (const candidate of decisionCandidates) {
                const record = asRecord(candidate);
                if (!record) continue;
                const title = firstText(record.title, record.displayName, record.content);
                if (!title) continue;
                const constraint = record.kind === "constraint" || record.type === "constraint";
                const collection = constraint ? state.constraints : state.decisions;
                const id = firstText(record.id, record.ref, `decision-${hashText(title)}`);
                const item = {
                    id,
                    kind: constraint ? "constraint" : "decision",
                    title: text(title, 240, ""),
                    status: normalizeDecisionStatus(record.status, constraint),
                    rationale: text(record.rationale ?? record.content ?? "", 2400, ""),
                    refs: stringArray(record.refs, 20, 500),
                    tags: stringArray(record.tags, 12, 80),
                    source,
                    createdAt: text(record.createdAt, 80, isoNow(this.now())),
                    updatedAt: text(record.updatedAt, 80, isoNow(this.now())),
                };
                upsertById(collection, item);
                hydrated[constraint ? "constraints" : "decisions"] += 1;
            }

            const memories = mergeArrays(
                root.memories,
                root.items,
                root.recallContext?.memories,
                root.recall_context?.memories,
            );
            hydrated.memories = memories.filter(Boolean).length;
            if (memories.length) {
                state.sync.memoryOverview = {
                    ...(asRecord(state.sync.memoryOverview) ?? {}),
                    recallItems: memories.length,
                };
            }
            const overview = asRecord(root.memoryOverview ?? root.memory_overview ?? root.overview);
            if (overview) {
                state.sync.memoryOverview = sanitizeObjectNumbers(overview, 16);
            }

            state.sync.provenance = "xmemo";
            state.sync.source = source;
            state.sync.lastSyncedAt = isoNow(this.now());
            state.sync.sources = Array.from(new Set([
                ...state.sync.sources,
                source,
                ...collectPayloadSourceNames(root),
            ])).slice(0, 20);
            return {
                workspaceKey: state.workspaceKey,
                hydrated,
                provenance: state.sync.provenance,
                lastSyncedAt: state.sync.lastSyncedAt,
            };
        });
    }

    async #mutate(workspaceKey, operation) {
        const key = safeWorkspaceKey(workspaceKey);
        const previous = this.#queues.get(key) ?? Promise.resolve();
        const job = previous.catch(() => {}).then(async () => {
            const state = await this.#readOrDefault(key);
            const result = await operation(state);
            state.revision = Number(state.revision || 0) + 1;
            state.updatedAt = isoNow(this.now());
            this.#cache.set(key, state);
            await this.#persist(key, state);
            return { ...result, snapshot: clone(state) };
        });
        this.#queues.set(key, job);
        try {
            return await job;
        } finally {
            if (this.#queues.get(key) === job) this.#queues.delete(key);
        }
    }

    async #readOrDefault(workspaceKey) {
        const cached = this.#cache.get(workspaceKey);
        if (cached) return clone(cached);
        try {
            const persisted = JSON.parse(await readFile(this.fileFor(workspaceKey), "utf8"));
            return normalizePersistedState(persisted, workspaceKey, {}, this.now());
        } catch (error) {
            if (error?.code === "ENOENT") return createWorkspaceState(workspaceKey, {}, this.now());
            throw error;
        }
    }

    async #persist(workspaceKey, state) {
        await mkdir(this.storageDir, { recursive: true, mode: 0o700 });
        const destination = this.fileFor(workspaceKey);
        const temporary = `${destination}.${process.pid}.${randomUUID()}.tmp`;
        await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, {
            encoding: "utf8",
            mode: 0o600,
        });
        try {
            await rename(temporary, destination);
        } catch (error) {
            if (!["EEXIST", "EPERM"].includes(error?.code)) throw error;
            await rm(destination, { force: true });
            await rename(temporary, destination);
        } finally {
            await rm(temporary, { force: true });
        }
    }
}

function normalizePersistedState(value, workspaceKey, seed, now) {
    const fallback = createWorkspaceState(workspaceKey, seed, now);
    const record = asRecord(value);
    if (!record) return fallback;
    const project = asRecord(record.project);
    const sync = asRecord(record.sync);
    const workingState = asRecord(record.workingState);
    return {
        ...fallback,
        schemaVersion: WORKSPACE_SCHEMA_VERSION,
        workspaceKey,
        revision: finiteNumber(record.revision, 0),
        updatedAt: text(record.updatedAt, 80, fallback.updatedAt),
        activeTab: enumValue(record.activeTab, WORKSPACE_TABS, fallback.activeTab),
        project: {
            ...fallback.project,
            displayName: text(project?.displayName, 180, fallback.project.displayName),
            projectId: text(project?.projectId, 180, ""),
            description: text(project?.description, 1200, ""),
            lifecycle: text(project?.lifecycle, 40, "active"),
            repoSlug: text(project?.repoSlug, 240, ""),
            gitBranch: text(project?.gitBranch, 180, ""),
            gitCommit: text(project?.gitCommit, 64, ""),
        },
        sync: {
            provenance: sync?.provenance === "xmemo" ? "xmemo" : "local",
            source: text(sync?.source, 120, fallback.sync.source),
            lastSyncedAt: nullableText(sync?.lastSyncedAt, 80),
            sources: stringArray(sync?.sources, 20, 120),
            memoryOverview: asRecord(sync?.memoryOverview)
                ? sanitizeObjectNumbers(sync.memoryOverview, 16)
                : null,
        },
        workingState: {
            currentTask: text(workingState?.currentTask, 500, ""),
            nextAction: text(workingState?.nextAction, 500, ""),
            blockedReason: text(workingState?.blockedReason, 700, ""),
            updatedAt: text(workingState?.updatedAt, 80, fallback.updatedAt),
        },
        decisions: Array.isArray(record.decisions)
            ? record.decisions.map((item) => normalizeDecision(item, "decision")).filter(Boolean)
            : [],
        constraints: Array.isArray(record.constraints)
            ? record.constraints.map((item) => normalizeDecision(item, "constraint")).filter(Boolean)
            : [],
        todos: Array.isArray(record.todos)
            ? record.todos.map((item) => normalizeTodo(item, now)).filter(Boolean)
            : [],
        ledgerEntries: Array.isArray(record.ledgerEntries)
            ? record.ledgerEntries.map((item) => normalizeLedgerEntry(item, now, { allowMissingAmount: true })).filter(Boolean)
            : [],
        handoffs: Array.isArray(record.handoffs)
            ? record.handoffs.map((item) => normalizeHandoff(item, now)).filter(Boolean)
            : [],
    };
}

function normalizeDecision(value, expectedKind) {
    const record = asRecord(value);
    const title = text(record?.title, 240, "");
    if (!record || !title) return null;
    return {
        id: text(record.id, 128, hashText(title)),
        kind: expectedKind,
        title,
        status: normalizeDecisionStatus(record.status, expectedKind === "constraint"),
        rationale: text(record.rationale, 2400, ""),
        refs: stringArray(record.refs, 20, 500),
        tags: stringArray(record.tags, 12, 80),
        source: text(record.source, 80, "Local Artifact"),
        createdAt: text(record.createdAt, 80, text(record.updatedAt, 80, isoNow(new Date(0)))),
        updatedAt: text(record.updatedAt, 80, isoNow(new Date(0))),
    };
}

function normalizeTodo(value, now) {
    const record = asRecord(value);
    const title = firstText(record?.title, record?.content);
    if (!record || !title) return null;
    const rawPriority = firstText(record.priority, record.priorityCode, "P2");
    const status = record.blocked === true
        ? "blocked"
        : normalizeTodoStatus(record.status ?? record.item_status);
    return {
        id: text(record.id ?? record.todoId ?? record.sourceTodoId, 128, ""),
        title: text(title, 300, ""),
        description: text(record.description, 1600, ""),
        status,
        priority: normalizePriority(rawPriority),
        dueAt: nullableDate(record.dueAt ?? record.due_at),
        tags: stringArray(record.tags, 12, 80),
        project: text(record.project, 180, ""),
        blockedReason: text(record.blockedReason ?? record.blocked_reason, 700, ""),
        linkedDecisionIds: stringArray(record.linkedDecisionIds, 20, 128),
        source: text(record.source, 80, "Local Artifact"),
        createdAt: text(record.createdAt, 80, isoNow(now)),
        updatedAt: text(record.updatedAt, 80, isoNow(now)),
    };
}

function normalizeLedgerEntry(value, now, { allowMissingAmount = false } = {}) {
    const record = asRecord(value);
    const item = firstText(record?.item, record?.description, record?.title);
    if (!record || !item) return null;
    const amountValue = record.amount;
    let amount = "";
    if (amountValue !== undefined && amountValue !== null && amountValue !== "") {
        amount = decimal(amountValue, "amount").toString();
    } else if (!allowMissingAmount) {
        throw new WorkspaceInputError("invalid_amount", "Ledger amount must be a decimal number.");
    }
    return {
        id: text(record.id ?? record.transactionId, 128, ""),
        transactionDate: nullableDate(record.transactionDate ?? record.transaction_date),
        transactionType: enumValue(
            firstText(record.transactionType, record.transaction_type),
            LEDGER_TYPES,
            "expense",
        ),
        item: text(item, 300, ""),
        merchant: text(record.merchant, 180, ""),
        category: text(record.category, 120, "Uncategorized"),
        amount,
        currency: text(record.currency, 12, "USD").toUpperCase(),
        recurring: Boolean(record.recurring),
        cadence: text(record.cadence, 80, ""),
        paymentMethod: text(record.paymentMethod ?? record.payment_method, 120, ""),
        note: text(record.note, 1600, ""),
        project: text(record.project, 180, ""),
        source: text(record.source, 80, "Local Artifact"),
        createdAt: text(record.createdAt, 80, isoNow(now)),
        updatedAt: text(record.updatedAt, 80, isoNow(now)),
    };
}

function normalizeHandoff(value, now) {
    const record = asRecord(value);
    const summary = text(record?.summary, 1600, "");
    if (!record || !summary) return null;
    return {
        id: text(record.id, 128, hashText(summary)),
        summary,
        verifiedOutcomes: stringArray(record.verifiedOutcomes, 40, 900),
        openRisksOrDrift: stringArray(record.openRisksOrDrift, 40, 900),
        singleNextAction: text(record.singleNextAction, 700, ""),
        gitBranch: text(record.gitBranch, 180, ""),
        gitCommit: text(record.gitCommit, 64, ""),
        sourceAgent: enumAgent(record.sourceAgent, "GitHub Copilot"),
        targetAgent: enumAgent(record.targetAgent, "Next agent"),
        source: text(record.source, 80, "Local Artifact"),
        createdAt: text(record.createdAt, 80, isoNow(now)),
        updatedAt: text(record.updatedAt, 80, isoNow(now)),
        syncedAt: nullableText(record.syncedAt, 80),
    };
}

function collectTodoPayloads(root) {
    const todo = asRecord(root.todo);
    const columns = asRecord(root.columns) ?? asRecord(todo?.columns);
    const projectPage = asRecord(root.initialTabPage?.page);
    return mergeArrays(
        root.todos,
        todo?.items,
        todo?.todos,
        columns?.open,
        columns?.inProgress,
        columns?.in_progress,
        columns?.completed,
        root.focus?.recommended,
        root.focus?.dueToday,
        root.focus?.inProgress,
        projectPage?.data?.items,
    );
}

function collectLedgerPayloads(root) {
    const ledger = asRecord(root.ledger);
    return mergeArrays(
        root.ledgerEntries,
        root.transactions,
        root.recentTransactions,
        ledger?.entries,
        ledger?.transactions,
        ledger?.recentTransactions,
    );
}

function collectPayloadSourceNames(root) {
    const names = [];
    for (const [key, value] of Object.entries(root)) {
        if (value !== undefined && ["project", "todo", "todos", "ledger", "memoryOverview", "memory_overview", "recallContext", "recall_context"].includes(key)) {
            names.push(key);
        }
    }
    return names;
}

function parsePayload(value) {
    if (typeof value === "string") {
        try {
            return parsePayload(JSON.parse(value));
        } catch {
            return {};
        }
    }
    const record = asRecord(value);
    if (!record) return {};
    const unwrapped =
        record.structuredContent ??
        record.result ??
        record.data;
    if (unwrapped && unwrapped !== value) return parsePayload(unwrapped);
    return record;
}

function normalizeTodoStatus(value) {
    const status = String(value ?? "").trim().toLowerCase().replaceAll("-", "_");
    if (status === "inprogress") return "in_progress";
    if (status === "done" || status === "complete") return "completed";
    return enumValue(status, TODO_STATUSES, "open");
}

function normalizePriority(value) {
    const priority = String(value ?? "").trim();
    if (/^p[0-3]$/i.test(priority)) return priority.toUpperCase();
    const lower = priority.toLowerCase();
    if (lower === "urgent" || lower === "critical" || lower === "high") return "P1";
    if (lower === "low") return "P3";
    return "P2";
}

function normalizeDecisionStatus(value, constraint) {
    const status = String(value ?? "").trim().toLowerCase();
    if (constraint) {
        return enumValue(status, ["active", "waived", "superseded"], "active");
    }
    if (status === "resolved") return "accepted";
    return enumValue(status, ["proposed", "accepted", "superseded"], "proposed");
}

function enumAgent(value, fallback) {
    const allowed = [
        "GitHub Copilot",
        "Claude Code",
        "Codex",
        "ChatGPT",
        "Cursor",
        "Next agent",
    ];
    return enumValue(value, allowed, fallback);
}

function requiredText(value, maxLength, label) {
    const result = text(value, maxLength, "");
    if (!result) throw new WorkspaceInputError("invalid_input", `${label} is required.`);
    return result;
}

function text(value, maxLength, fallback = "") {
    if (value === undefined || value === null) return fallback;
    return String(value).replace(/\r\n?/g, "\n").trim().slice(0, maxLength);
}

function firstText(...values) {
    for (const value of values) {
        if (value === undefined || value === null) continue;
        const result = String(value).trim();
        if (result) return result;
    }
    return "";
}

function nullableText(value, maxLength) {
    const result = text(value, maxLength, "");
    return result || null;
}

function nullableDate(value) {
    const result = String(value ?? "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(result) ? result : null;
}

function decimal(value, label) {
    const raw = typeof value === "number" ? String(value) : String(value ?? "").trim();
    if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) {
        throw new WorkspaceInputError("invalid_amount", `${label} must be a positive decimal number.`);
    }
    const result = Number(raw);
    if (!Number.isFinite(result)) {
        throw new WorkspaceInputError("invalid_amount", `${label} must be finite.`);
    }
    return result;
}

function enumValue(value, allowed, fallback) {
    const candidate = String(value ?? "").trim();
    return allowed.includes(candidate) ? candidate : fallback;
}

function stringArray(value, maximum = 20, maxLength = 300, fallback = []) {
    if (!Array.isArray(value)) return [...fallback];
    return Array.from(new Set(
        value.map((entry) => text(entry, maxLength, "")).filter(Boolean),
    )).slice(0, maximum);
}

function sanitizeObjectNumbers(value, maxKeys) {
    const result = {};
    let count = 0;
    for (const [key, entry] of Object.entries(asRecord(value) ?? {})) {
        if (count >= maxKeys) break;
        if (typeof entry === "number" && Number.isFinite(entry)) result[key] = entry;
        else if (typeof entry === "string" && entry.length <= 120) result[key] = entry;
        else if (Array.isArray(entry)) {
            result[key] = entry.slice(0, 20).map((item) => typeof item === "string" ? text(item, 120, "") : null).filter(Boolean);
        }
        count += 1;
    }
    return result;
}

function finiteNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? Math.trunc(number) : fallback;
}

function upsertById(collection, item) {
    const index = collection.findIndex((entry) => entry.id === item.id);
    if (index === -1) collection.push(item);
    else collection[index] = item;
}

function mergeArrays(...values) {
    return values.flatMap((value) => Array.isArray(value) ? value : []);
}

function findRecord(...values) {
    return values.map(asRecord).find(Boolean) ?? null;
}

function asRecord(value) {
    return value && typeof value === "object" && !Array.isArray(value)
        ? value
        : null;
}

function isoNow(value) {
    const date = value instanceof Date ? value : new Date(value);
    return date.toISOString();
}

function humanizeSlug(value) {
    return value.replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function hashText(value) {
    let hash = 0;
    for (const character of String(value)) {
        hash = ((hash << 5) - hash + character.charCodeAt(0)) | 0;
    }
    return `item-${Math.abs(hash).toString(36)}`;
}

function clone(value) {
    return structuredClone(value);
}

function assertNoSecretMaterial(value) {
    let serialized = "";
    try {
        serialized = JSON.stringify(value);
    } catch {
        throw new WorkspaceInputError("invalid_input", "Canvas input must be JSON-serializable.");
    }
    const patterns = [
        /\bBearer\s+[A-Za-z0-9._~+/-]{12,}/i,
        /\b(?:gho_|ghp_|github_pat_|sk-|pk_live_|sk_live_)[A-Za-z0-9_-]{12,}/i,
        /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/,
        /\bXMEMO_KEY\s*[:=]\s*["']?[A-Za-z0-9._-]{8,}/i,
        /"(?:authorization|apiKey|api_key|access_token|refresh_token|client_secret|cookie)"\s*:\s*"(?!\s*$)[^"]{8,}"/i,
    ];
    if (patterns.some((pattern) => pattern.test(serialized))) {
        throw new WorkspaceInputError(
            "secret_material_rejected",
            "Secret or credential-like material is not allowed in Canvas state.",
        );
    }
}
