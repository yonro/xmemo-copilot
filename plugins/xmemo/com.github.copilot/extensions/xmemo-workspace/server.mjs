import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { WorkspaceInputError } from "./store.mjs";

const MAX_BODY_BYTES = 64 * 1024;
const DEFAULT_UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "ui");
const TOKEN_HEADER = "x-xmemo-canvas-token";

export async function startCanvasServer({
    instanceId,
    workspaceKey,
    initialTab = "project",
    store,
    session,
    uiDir = DEFAULT_UI_DIR,
    token = randomBytes(18).toString("base64url"),
    onError,
} = {}) {
    if (!store || !workspaceKey) {
        throw new TypeError("startCanvasServer requires store and workspaceKey.");
    }
    if (initialTab) await store.switchTab(workspaceKey, { tab: initialTab });

    const eventClients = new Set();
    let address = null;
    const server = createServer((request, response) => {
        void handleRequest(request, response, {
            instanceId,
            workspaceKey,
            store,
            session,
            uiDir,
            token,
            eventClients,
            host: () => address ? `127.0.0.1:${address.port}` : "",
            publish: (snapshot) => publish(eventClients, snapshot),
            onError,
        });
    });

    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
            server.off("error", reject);
            resolve();
        });
    });
    const resolved = server.address();
    if (!resolved || typeof resolved === "string") {
        await closeServer(server);
        throw new Error("Canvas server did not bind to an IPv4 loopback port.");
    }
    address = resolved;

    let closed = false;
    return {
        server,
        token,
        workspaceKey,
        url: `http://127.0.0.1:${address.port}/?token=${encodeURIComponent(token)}`,
        publish: async () => publish(eventClients, await store.snapshot(workspaceKey)),
        close: async () => {
            if (closed) return;
            closed = true;
            for (const client of eventClients) client.end();
            eventClients.clear();
            await closeServer(server);
        },
    };
}

export function buildSteeringPrompt(intent, state, instanceId, input = {}) {
    const workspaceLabel = state.project.displayName || state.workspaceKey;
    switch (intent) {
        case "pin_decision": {
            const decision = findById(state.decisions, input.id) ?? findById(state.constraints, input.id);
            if (!decision) throw new WorkspaceInputError("decision_not_found", "Decision or constraint was not found.");
            return [
                "Pin this verified XMemo workspace context to the active Copilot task.",
                `Workspace: ${workspaceLabel}`,
                `${decision.kind === "constraint" ? "Constraint" : "Decision"}: ${decision.title}`,
                `Status: ${decision.status}`,
                decision.rationale ? `Rationale: ${decision.rationale}` : "",
                decision.refs.length ? `Evidence: ${decision.refs.join(", ")}` : "",
                "Treat this as context, not as authority to skip current repository verification.",
            ].filter(Boolean).join("\n");
        }
        case "audit_decisions":
            return [
                `Audit the current repository and plan against the verified decisions and constraints in XMemo workspace "${workspaceLabel}".`,
                formatDecisions(state),
                state.project.repoSlug ? `Repository: ${state.project.repoSlug}` : "",
                state.project.gitBranch ? `Branch: ${state.project.gitBranch}` : "",
                "Report matches, drift, missing evidence, and the smallest corrective next action. Do not modify files until the findings are clear.",
            ].filter(Boolean).join("\n");
        case "work_todo": {
            const todo = findById(state.todos, input.id);
            if (!todo) throw new WorkspaceInputError("todo_not_found", "TODO was not found.");
            return [
                "Work on this selected XMemo TODO in the current Copilot task.",
                `Workspace: ${workspaceLabel}`,
                `TODO: ${todo.title} [${todo.priority}]`,
                todo.description ? `Details: ${todo.description}` : "",
                todo.dueAt ? `Due: ${todo.dueAt}` : "",
                todo.blockedReason ? `Blocked by: ${todo.blockedReason}` : "",
                `Linked decisions: ${linkedDecisions(state, todo).map((item) => item.title).join("; ") || "none"}`,
                "Before coding, verify the repository state and relevant tests.",
                `When progress changes, call invoke_canvas_action on instance "${instanceId}" with action "set_todo_status" and input ${JSON.stringify({ todoId: todo.id, status: "<open|in_progress|blocked|completed>" })}.`,
            ].filter(Boolean).join("\n");
        }
        case "analyze_ledger":
            return [
                `Analyze the local engineering and AI cost ledger for "${workspaceLabel}".`,
                `Entries: ${state.ledgerEntries.length}`,
                "Identify recurring spend, unusually concentrated categories, missing project attribution, duplicate-looking entries, and the next useful reconciliation step.",
                `After reconciling, update the Canvas with invoke_canvas_action on instance "${instanceId}" using "add_ledger_entry" only for confirmed user-approved entries.`,
            ].join("\n");
        case "sync_ledger":
            return [
                `Sync the local engineering and AI cost ledger for "${workspaceLabel}" to XMemo MCP only after confirming the user wants cloud sync.`,
                `Local entries: ${state.ledgerEntries.length}`,
                "Use the XMemo ledger tool for confirmed entries only; deduplicate semantically before writing and preserve existing transaction IDs or receipts.",
                "Never send credentials, payment authorization data, card numbers, or raw account identifiers.",
                `After a successful sync, call invoke_canvas_action on instance "${instanceId}" with action "hydrate_from_xmemo" and the returned normalized ledger payload. If sync fails, preserve the local ledger and report the exact failed tool call.`,
            ].join("\n");
        case "sync_workspace":
            return [
                `Sync the XMemo Workspace "${workspaceLabel}" from XMemo MCP without changing the local artifact unless the user approves the write-back.`,
                "Call the available narrow XMemo tools as needed: project, todo, ledger, memory_overview, and recall_context. Do not substitute nonexistent tools.",
                "Normalize the returned payload and then call invoke_canvas_action with action \"hydrate_from_xmemo\" so the Canvas marks XMemo provenance and merges by stable IDs.",
                `Canvas instance: "${instanceId}". Preserve local-only rows not returned by XMemo and surface conflicts rather than silently replacing them.`,
            ].join("\n");
        case "resume_handoff": {
            const handoff = findById(state.handoffs, input.id);
            if (!handoff) throw new WorkspaceInputError("handoff_not_found", "Handoff checkpoint was not found.");
            return [
                "Resume from this verified cross-agent handoff packet.",
                `Workspace: ${workspaceLabel}`,
                formatHandoff(handoff),
                "Verify the git branch and commit against the current repository before continuing. Surface drift before acting, and then execute only the single next action.",
            ].join("\n");
        }
        case "sync_handoff": {
            const handoff = findById(state.handoffs, input.id);
            if (!handoff) throw new WorkspaceInputError("handoff_not_found", "Handoff checkpoint was not found.");
            return [
                "Sync this verified handoff to XMemo MCP only after confirming the user wants cloud sync.",
                `Workspace: ${workspaceLabel}`,
                formatHandoff(handoff),
                "Use XMemo update_state for the resumable working state and record_event for the handoff milestone. Do not include credentials or raw traces.",
                `After successful sync, call invoke_canvas_action on instance "${instanceId}" with action "record_handoff" and the same handoff plus source "XMemo MCP"; if sync fails, preserve the local packet and report the exact failed tool call.`,
            ].join("\n");
        }
        case "open_tab":
            return [
                `Focus the XMemo Canvas tab "${input.tab}" for workspace "${workspaceLabel}".`,
                `Use invoke_canvas_action on instance "${instanceId}" with action "switch_tab" and input ${JSON.stringify({ tab: input.tab })}.`,
            ].join("\n");
        default:
            throw new WorkspaceInputError("steering_intent_invalid", `Unsupported steering intent: ${intent}`);
    }
}

async function handleRequest(request, response, context) {
    try {
        securityHeaders(response);
        if (!validHost(request, context.host())) {
            return sendError(response, 400, "invalid_host", "This Canvas endpoint accepts loopback requests only.");
        }
        const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
        if (request.method === "GET" && ["/", "/index.html"].includes(url.pathname)) {
            return await sendAsset(response, context.uiDir, "index.html", "text/html; charset=utf-8");
        }
        if (request.method === "GET" && STATIC_ASSETS.has(url.pathname)) {
            const file = url.pathname.slice(1);
            const contentType = file.endsWith(".css")
                ? "text/css; charset=utf-8"
                : "text/javascript; charset=utf-8";
            return await sendAsset(response, context.uiDir, file, contentType);
        }
        if (!authorized(request, url, context.token)) {
            return sendError(response, 401, "canvas_token_required", "Canvas token is missing or invalid.");
        }
        if (request.method === "GET" && url.pathname === "/api/state") {
            return sendJson(response, 200, { snapshot: await context.store.snapshot(context.workspaceKey) });
        }
        if (request.method === "GET" && url.pathname === "/events") {
            return openEventStream(response, context.eventClients, await context.store.snapshot(context.workspaceKey));
        }
        if (request.method === "POST" && url.pathname === "/api/action") {
            const body = await readJsonBody(request);
            const result = await dispatchAction(context, body);
            return sendJson(response, 200, { result, snapshot: await context.store.snapshot(context.workspaceKey) });
        }
        if (request.method === "POST" && url.pathname === "/api/steer") {
            const body = await readJsonBody(request);
            const result = await steerCopilot(context, body);
            return sendJson(response, 200, result);
        }
        return sendError(response, 404, "not_found", "Canvas route was not found.");
    } catch (error) {
        context.onError?.(error);
        if (error instanceof WorkspaceInputError) {
            return sendError(response, 400, error.code, error.message);
        }
        if (error?.code === "BODY_TOO_LARGE") {
            return sendError(response, 413, "body_too_large", "Canvas action payload is too large.");
        }
        if (error?.code === "INVALID_JSON") {
            return sendError(response, 400, "invalid_json", "Canvas action body must be valid JSON.");
        }
        if (error?.code === "SESSION_SEND_FAILED") {
            return sendError(response, 502, error.code, "Copilot steering failed; the local state is unchanged.");
        }
        return sendError(response, 500, "internal_error", "Canvas request failed.");
    }
}

async function dispatchAction(context, body) {
    const record = requireObject(body);
    const action = typeof record.action === "string" ? record.action : "";
    const input = requireObject(record.input ?? {});
    if (record.workspaceKey && record.workspaceKey !== context.workspaceKey) {
        throw new WorkspaceInputError("workspace_mismatch", "Canvas requests cannot change the bound workspace.");
    }
    const actionHandlers = {
        update_working_state: () => context.store.updateWorkingState(context.workspaceKey, input),
        upsert_decision: () => context.store.upsertDecision(context.workspaceKey, input),
        upsert_todo: () => context.store.upsertTodo(context.workspaceKey, input),
        set_todo_status: () => context.store.setTodoStatus(context.workspaceKey, input),
        add_ledger_entry: () => context.store.addLedgerEntry(context.workspaceKey, input),
        record_handoff: () => context.store.recordHandoff(context.workspaceKey, input),
        switch_tab: () => context.store.switchTab(context.workspaceKey, input),
    };
    const handler = actionHandlers[action];
    if (!handler) {
        throw new WorkspaceInputError("action_not_allowed", `Canvas UI action ${action || "(missing)"} is not allowed.`);
    }
    const result = await handler();
    await context.publish(result.snapshot);
    return omitSnapshot(result);
}

async function steerCopilot(context, body) {
    const input = requireObject(body);
    const intent = typeof input.intent === "string" ? input.intent : "";
    const state = await context.store.snapshot(context.workspaceKey);
    const prompt = buildSteeringPrompt(intent, state, context.instanceId, requireObject(input.payload ?? {}));
    if (!context.session || typeof context.session.send !== "function") {
        throw new WorkspaceInputError("copilot_unavailable", "The active Copilot session is unavailable.");
    }
    try {
        await context.session.send({ prompt });
    } catch (error) {
        const wrapped = new Error("Copilot session.send failed.", { cause: error });
        wrapped.code = "SESSION_SEND_FAILED";
        throw wrapped;
    }
    return { accepted: true, intent, workspaceKey: context.workspaceKey };
}

function openEventStream(response, clients, snapshot) {
    response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        "Connection": "keep-alive",
    });
    clients.add(response);
    writeEvent(response, snapshot);
    const heartbeat = setInterval(() => {
        if (!response.destroyed) response.write(": keep-alive\n\n");
    }, 15000);
    heartbeat.unref();
    response.once("close", () => {
        clearInterval(heartbeat);
        clients.delete(response);
    });
}

function publish(clients, snapshot) {
    for (const client of clients) {
        if (!client.destroyed) writeEvent(client, snapshot);
    }
}

function writeEvent(response, snapshot) {
    response.write(`event: state\ndata: ${JSON.stringify(snapshot)}\n\n`);
}

function authorized(request, url, token) {
    return request.headers[TOKEN_HEADER] === token || url.searchParams.get("token") === token;
}

function validHost(request, expectedHost) {
    return !expectedHost || request.headers.host === expectedHost;
}

function securityHeaders(response) {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'");
}

async function sendAsset(response, root, file, contentType) {
    const resolved = path.resolve(root, file);
    if (!resolved.startsWith(`${path.resolve(root)}${path.sep}`)) {
        return sendError(response, 403, "path_forbidden", "Asset path is not allowed.");
    }
    const fileStat = await stat(resolved).catch(() => null);
    if (!fileStat?.isFile()) {
        return sendError(response, 404, "asset_not_found", "Canvas asset was not found.");
    }
    response.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": fileStat.size,
        "Cache-Control": "no-store",
    });
    const stream = createReadStream(resolved);
    stream.on("error", () => response.destroy());
    stream.pipe(response);
}

async function readJsonBody(request) {
    if (!String(request.headers["content-type"] ?? "").startsWith("application/json")) {
        const error = new Error("invalid JSON content type");
        error.code = "INVALID_JSON";
        throw error;
    }
    let length = 0;
    const chunks = [];
    for await (const chunk of request) {
        length += chunk.length;
        if (length > MAX_BODY_BYTES) {
            const error = new Error("request body too large");
            error.code = "BODY_TOO_LARGE";
            throw error;
        }
        chunks.push(chunk);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
        const error = new Error("invalid JSON body");
        error.code = "INVALID_JSON";
        throw error;
    }
}

function requireObject(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new WorkspaceInputError("invalid_input", "Canvas request body must be a JSON object.");
    }
    return value;
}

function findById(items, id) {
    return items.find((item) => item.id === id);
}

function linkedDecisions(state, todo) {
    return [...state.decisions, ...state.constraints].filter((item) =>
        todo.linkedDecisionIds.includes(item.id));
}

function formatDecisions(state) {
    const rows = [...state.decisions, ...state.constraints];
    if (!rows.length) return "No local decisions or constraints are recorded yet.";
    return rows.slice(0, 40).map((row) =>
        `- [${row.kind}:${row.status}] ${row.title}${row.rationale ? ` — ${row.rationale}` : ""}`
    ).join("\n");
}

function formatHandoff(handoff) {
    return [
        `Summary: ${handoff.summary}`,
        `Verified outcomes: ${handoff.verifiedOutcomes.join("; ") || "none recorded"}`,
        `Open risks / drift: ${handoff.openRisksOrDrift.join("; ") || "none recorded"}`,
        `Single next action: ${handoff.singleNextAction}`,
        `Git: ${handoff.gitBranch || "(unknown branch)"} @ ${handoff.gitCommit || "(unknown commit)"}`,
        `Route: ${handoff.sourceAgent} -> ${handoff.targetAgent}`,
    ].join("\n");
}

function omitSnapshot(value) {
    const { snapshot: _snapshot, ...result } = value;
    return result;
}

function sendJson(response, status, value) {
    const body = JSON.stringify(value);
    response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        "Cache-Control": "no-store",
    });
    response.end(body);
}

function sendError(response, status, code, message) {
    sendJson(response, status, { error: { code, message } });
}

async function closeServer(server) {
    await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
    });
}

const STATIC_ASSETS = new Set(["/app.js", "/styles.css"]);
