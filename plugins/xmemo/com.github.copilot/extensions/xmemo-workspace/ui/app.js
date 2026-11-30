export function compareCurrencyCode(left, right) {
    if (left === right) return 0;
    if (left === "USD") return -1;
    if (right === "USD") return 1;
    return String(left).localeCompare(String(right));
}

export function formatAmount(value, currency = "USD") {
    const numeric = Number(value || 0);
    const normalizedCurrency = String(currency || "USD").trim().toUpperCase() || "USD";
    try {
        return new Intl.NumberFormat("en-US", {
            style: "currency",
            currency: normalizedCurrency,
        }).format(numeric);
    } catch {
        return `${numeric.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${normalizedCurrency}`.trim();
    }
}

export function buildCurrencyCategoryGroups(entries = []) {
    const byCurrency = new Map();
    for (const entry of entries) {
        if (!entry || entry.transactionType !== "expense") continue;
        const amount = Number(entry.amount || 0);
        if (!Number.isFinite(amount) || amount <= 0) continue;
        const currency = String(entry.currency || "USD").trim().toUpperCase() || "USD";
        const category = String(entry.category || "Uncategorized").trim() || "Uncategorized";
        let categories = byCurrency.get(currency);
        if (!categories) {
            categories = new Map();
            byCurrency.set(currency, categories);
        }
        categories.set(category, (categories.get(category) ?? 0) + amount);
    }

    const groups = [];
    for (const currency of [...byCurrency.keys()].sort(compareCurrencyCode)) {
        const categories = byCurrency.get(currency);
        const sortedRows = [...categories.entries()].sort((left, right) =>
            right[1] - left[1] || left[0].localeCompare(right[0]));
        const maxAmount = Math.max(...sortedRows.map(([, amount]) => amount), 1);
        const total = sortedRows.reduce((sum, [, amount]) => sum + amount, 0);
        groups.push({
            currency,
            total,
            formattedTotal: formatAmount(total, currency),
            maxAmount,
            categories: sortedRows.map(([category, amount]) => ({
                category,
                amount,
                formattedAmount: formatAmount(amount, currency),
                widthPercent: Math.max(4, Math.round((amount / maxAmount) * 100)),
            })),
        });
    }
    return groups;
}

export function deriveLedgerMonthOptions(entries = [], now = new Date()) {
    const months = new Set();
    if (now instanceof Date && Number.isFinite(now.getTime())) {
        months.add(now.toISOString().slice(0, 7));
    }
    for (const entry of entries) {
        const candidate = String(entry?.transactionDate ?? "").slice(0, 7);
        if (/^\d{4}-\d{2}$/.test(candidate)) {
            months.add(candidate);
        }
    }
    return ["all", ...[...months].sort((left, right) => right.localeCompare(left))];
}

function bootCanvasApp() {
    const token = new URL(window.location.href).searchParams.get("token") ?? "";
    const todoState = {
        layout: "board",
        search: "",
        status: "all",
        priority: "all",
        project: "all",
        tag: "all",
    };
    const ledgerState = { month: "all", currency: "all", category: "all", search: "" };
    let snapshot = null;
    let toastTimer = null;

    const $ = (selector) => document.querySelector(selector);

    const elements = {
        workspaceTitle: $("#workspace-title"),
        workspaceDescription: $("#workspace-description"),
        syncBadge: $("#sync-badge"),
        repoPill: $("#repo-pill"),
        branchPill: $("#branch-pill"),
        commitPill: $("#commit-pill"),
        updatedPill: $("#updated-pill"),
        currentTask: $("#current-task"),
        nextAction: $("#next-action"),
        blockedReason: $("#blocked-reason"),
        workingStateUpdated: $("#working-state-updated"),
        decisionCount: $("#decision-count"),
        constraintCount: $("#constraint-count"),
        openTodoCount: $("#open-todo-count"),
        handoffCount: $("#handoff-count"),
        decisionList: $("#decision-list"),
        constraintList: $("#constraint-list"),
        todoSmartFocus: $("#todo-smart-focus"),
        todoContainer: $("#todo-container"),
        ledgerKpis: $("#ledger-kpis"),
        ledgerRecurringSplit: $("#ledger-recurring-split"),
        ledgerCategoryBars: $("#ledger-category-bars"),
        ledgerTableBody: $("#ledger-table-body"),
        handoffList: $("#handoff-list"),
        toast: $("#toast"),
    };

    async function requestJson(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            headers: {
                "X-XMemo-Canvas-Token": token,
                ...(options.body ? { "Content-Type": "application/json" } : {}),
                ...(options.headers ?? {}),
            },
        });
        const payload = await response.json().catch(() => ({
            error: { message: `Canvas returned HTTP ${response.status}.` },
        }));
        if (!response.ok) {
            throw new Error(payload.error?.message || `Canvas request failed with HTTP ${response.status}.`);
        }
        return payload;
    }

    async function mutate(action, input = {}) {
        const result = await requestJson("/api/action", {
            method: "POST",
            body: JSON.stringify({
                action,
                workspaceKey: snapshot?.workspaceKey,
                input,
            }),
        });
        if (result.snapshot) applySnapshot(result.snapshot);
        return result.result;
    }

    async function steer(intent, payload = {}) {
        await requestJson("/api/steer", {
            method: "POST",
            body: JSON.stringify({ intent, payload }),
        });
        showToast("Sent to Copilot.");
    }

    function applySnapshot(next) {
        snapshot = next;
        render();
    }

    function render() {
        if (!snapshot) return;
        renderHeader();
        renderNavigation();
        renderProject();
        renderTodos();
        renderLedger();
        renderHandoffs();
    }

    function renderHeader() {
        const project = snapshot.project;
        setText(elements.workspaceTitle, project.displayName);
        setText(elements.workspaceDescription, project.description, "Local-first workbench for verified engineering continuity.");
        const synced = snapshot.sync.provenance === "xmemo";
        elements.syncBadge.textContent = synced ? "Synced · XMemo MCP" : "Local Artifact";
        elements.syncBadge.className = `badge ${synced ? "badge-synced" : "badge-neutral"}`;
        setText(elements.repoPill, project.repoSlug, "No repository detected");
        setText(elements.branchPill, project.gitBranch, "Branch unknown");
        setText(elements.commitPill, project.gitCommit ? project.gitCommit.slice(0, 12) : "Commit unknown");
        setText(elements.updatedPill, `Updated ${relativeTime(snapshot.updatedAt)}`);
    }

    function renderNavigation() {
        for (const button of document.querySelectorAll("[data-tab]")) {
            const active = button.dataset.tab === snapshot.activeTab;
            button.setAttribute("aria-selected", String(active));
        }
        for (const view of document.querySelectorAll("[data-view]")) {
            view.classList.toggle("is-active", view.dataset.view === snapshot.activeTab);
        }
    }

    function renderProject() {
        const working = snapshot.workingState;
        setText(elements.currentTask, working.currentTask);
        setText(elements.nextAction, working.nextAction);
        setText(elements.blockedReason, working.blockedReason, "No blocker recorded");
        setText(elements.workingStateUpdated, relativeTime(working.updatedAt));
        elements.decisionCount.textContent = String(snapshot.decisions.length);
        elements.constraintCount.textContent = String(snapshot.constraints.length);
        elements.openTodoCount.textContent = String(
            snapshot.todos.filter((todo) => todo.status !== "completed").length,
        );
        elements.handoffCount.textContent = String(snapshot.handoffs.length);
        renderProjectRecords(elements.decisionList, snapshot.decisions, "decision");
        renderProjectRecords(elements.constraintList, snapshot.constraints, "constraint");
    }

    function renderProjectRecords(container, records, fallbackKind) {
        container.replaceChildren();
        if (!records.length) {
            container.append(emptyState(`No ${fallbackKind === "decision" ? "decisions" : "constraints"} yet. Add the first verified record.`));
            return;
        }
        for (const record of [...records].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))) {
            const article = node("article", "record-card");
            const header = node("div", "record-card-header");
            const title = node("h4");
            title.textContent = record.title;
            const status = pill(record.status, `status-${record.status}`);
            header.append(title, status);

            const rationale = node("p", "muted");
            rationale.textContent = record.rationale || "No rationale supplied yet.";

            const refs = node("ul", "refs");
            for (const ref of record.refs) {
                const item = node("li");
                item.textContent = ref;
                refs.append(item);
            }
            const tags = tagRow(record.tags);
            const actions = node("div", "button-row");
            actions.append(
                actionButton("Pin to Copilot", "button button-secondary button-small", () =>
                    runAction(() => steer("pin_decision", { id: record.id }))),
                actionButton("Edit", "button button-quiet button-small", () => openDecisionDialog(record)),
            );
            article.append(header, rationale);
            if (record.refs.length) article.append(refs);
            if (record.tags.length) article.append(tags);
            article.append(actions);
            container.append(article);
        }
    }

    function renderTodos() {
        const open = snapshot.todos.filter((todo) => todo.status !== "completed");
        const blocked = snapshot.todos.filter((todo) => todo.status === "blocked");
        const focus = focusTodos(snapshot.todos);
        elements.todoSmartFocus.replaceChildren();
        elements.todoSmartFocus.append(
            textNode("strong", focus.length ? "Smart Focus" : "Board clear"),
            textNode("span", focus.length
                ? `${focus[0].title} · ${open.length} open · ${blocked.length} blocked`
                : "No active TODOs. Add an exact next action when work remains."),
        );
        if (focus.length) {
            elements.todoSmartFocus.append(actionButton("Work on this", "button button-small", () =>
                runAction(() => steer("work_todo", { id: focus[0].id }))));
        }

        const visible = filterTodos();
        updateTodoFilterOptions();
        elements.todoContainer.replaceChildren();
        if (!visible.length) {
            elements.todoContainer.append(emptyState("No TODOs match the current filters."));
            return;
        }
        if (todoState.layout === "list") {
            const list = node("div", "todo-list");
            for (const todo of visible) list.append(renderTodoCard(todo));
            elements.todoContainer.append(list);
            return;
        }
        const kanban = node("div", "kanban");
        const columns = [
            ["open", "Open"],
            ["in_progress", "In progress"],
            ["blocked", "Blocked"],
            ["completed", "Completed"],
        ];
        for (const [status, label] of columns) {
            const column = node("section", "kanban-column");
            const items = visible.filter((todo) => todo.status === status);
            const heading = node("div", "kanban-column-header");
            heading.append(textNode("h3", label), textNode("span", String(items.length)));
            const body = node("div", "todo-column-items");
            if (!items.length) body.append(emptyState("No items"));
            for (const todo of items) body.append(renderTodoCard(todo));
            column.append(heading, body);
            kanban.append(column);
        }
        elements.todoContainer.append(kanban);
    }

    function renderTodoCard(todo) {
        const card = node("article", "todo-card");
        const header = node("div", "todo-card-header");
        const titleWrap = node("div");
        const checkbox = node("input", "todo-checkbox");
        checkbox.type = "checkbox";
        checkbox.checked = todo.status === "completed";
        checkbox.setAttribute("aria-label", `Mark ${todo.title} ${todo.status === "completed" ? "open" : "complete"}`);
        checkbox.addEventListener("change", () =>
            runAction(() => mutate("set_todo_status", {
                todoId: todo.id,
                status: checkbox.checked ? "completed" : "open",
            })));
        const title = node("h4");
        title.append(checkbox, document.createTextNode(todo.title));
        titleWrap.append(title);
        const priority = pill(todo.priority, `priority-${todo.priority}`);
        header.append(titleWrap, priority);

        const meta = node("div", "todo-card-meta");
        meta.append(pill(prettyStatus(todo.status), `status-${todo.status}`));
        if (todo.dueAt) meta.append(pill(`Due ${todo.dueAt}`, ""));
        if (todo.project) meta.append(pill(todo.project, ""));
        if (todo.blockedReason) meta.append(pill(`Blocked: ${todo.blockedReason}`, "status-blocked"));
        const controls = node("div", "todo-card-controls");
        const statusSelect = node("select", "todo-status-select");
        statusSelect.setAttribute("aria-label", `Status for ${todo.title}`);
        for (const status of ["open", "in_progress", "blocked", "completed"]) {
            const option = document.createElement("option");
            option.value = status;
            option.textContent = prettyStatus(status);
            statusSelect.append(option);
        }
        statusSelect.value = todo.status;
        statusSelect.addEventListener("change", () =>
            runAction(() => mutate("set_todo_status", { todoId: todo.id, status: statusSelect.value })));
        const prioritySelect = node("select", "todo-priority-select");
        prioritySelect.setAttribute("aria-label", `Priority for ${todo.title}`);
        for (const priorityCode of ["P0", "P1", "P2", "P3"]) {
            const option = document.createElement("option");
            option.value = priorityCode;
            option.textContent = priorityCode;
            prioritySelect.append(option);
        }
        prioritySelect.value = todo.priority;
        prioritySelect.addEventListener("change", () =>
            runAction(() => mutate("upsert_todo", {
                id: todo.id,
                title: todo.title,
                description: todo.description,
                status: todo.status,
                priority: prioritySelect.value,
                ...(todo.dueAt ? { dueAt: todo.dueAt } : {}),
                tags: todo.tags,
                project: todo.project,
                blockedReason: todo.blockedReason,
                linkedDecisionIds: todo.linkedDecisionIds,
                source: todo.source,
            })));
        const workButton = actionButton("Work in Copilot", "button button-secondary button-small", () =>
            runAction(() => steer("work_todo", { id: todo.id })));
        controls.append(statusSelect, prioritySelect, workButton);

        card.append(header);
        const cleanDescription = String(todo.description ?? "").trim();
        if (cleanDescription) {
            const details = node("p", "muted todo-card-description");
            details.textContent = cleanDescription;
            card.append(details);
        }
        card.append(meta, controls);
        return card;
    }

    function renderLedger() {
        updateLedgerFilters();
        const entries = filteredLedgerEntries();
        const byCurrency = new Map();
        for (const entry of entries) {
            const currency = String(entry.currency || "USD").trim().toUpperCase() || "USD";
            const totals = byCurrency.get(currency) ?? { expense: 0, income: 0, refunds: 0, transfers: 0, recurring: 0 };
            const amount = Number(entry.amount || 0);
            if (entry.transactionType === "income") totals.income += amount;
            else if (entry.transactionType === "refund") totals.refunds += amount;
            else if (entry.transactionType === "transfer") totals.transfers += amount;
            else totals.expense += amount;
            if (entry.recurring) totals.recurring += 1;
            byCurrency.set(currency, totals);
        }
        elements.ledgerKpis.replaceChildren();
        if (!byCurrency.size) {
            elements.ledgerKpis.append(emptyState("No ledger entries yet. Local logging works without an XMemo account."));
        }
        for (const [currency, totals] of [...byCurrency.entries()].sort(([left], [right]) => compareCurrencyCode(left, right))) {
            const card = node("div");
            const title = textNode("strong", currency);
            const details = node("span");
            details.textContent = `Expense ${formatAmount(totals.expense, currency)} · Income ${formatAmount(totals.income, currency)} · Net ${formatAmount(totals.income - totals.expense + totals.refunds, currency)}`;
            card.append(title, details);
            elements.ledgerKpis.append(card);
        }
        const recurring = entries.filter((entry) => entry.recurring).length;
        elements.ledgerRecurringSplit.textContent = `${recurring} recurring · ${entries.length - recurring} one-time`;
        renderCategoryBars(entries);
        renderLedgerTable(entries);
    }

    function renderCategoryBars(entries) {
        const groups = buildCurrencyCategoryGroups(entries);
        elements.ledgerCategoryBars.replaceChildren();
        if (!groups.length) {
            elements.ledgerCategoryBars.append(emptyState("No expense categories in this view."));
            return;
        }
        for (const group of groups) {
            const section = node("section", "currency-bar-group");
            section.dataset.currency = group.currency;
            const header = node("div", "currency-group-header");
            header.append(
                pill(group.currency, "badge-neutral"),
                textNode("span", `Expense total ${group.formattedTotal}`),
            );
            section.append(header);
            for (const item of group.categories) {
                const row = node("div", "bar-row");
                const label = node("div", "bar-label");
                label.append(textNode("span", item.category), textNode("strong", item.formattedAmount));
                const track = node("div", "bar-track");
                const fill = node("div", "bar-fill");
                fill.style.width = `${item.widthPercent}%`;
                track.append(fill);
                row.append(label, track);
                section.append(row);
            }
            elements.ledgerCategoryBars.append(section);
        }
    }

    function renderLedgerTable(entries) {
        elements.ledgerTableBody.replaceChildren();
        if (!entries.length) {
            const row = node("tr");
            const cell = node("td");
            cell.colSpan = 6;
            cell.textContent = "No ledger entries match this view.";
            row.append(cell);
            elements.ledgerTableBody.append(row);
            return;
        }
        for (const entry of [...entries].sort((left, right) =>
            String(right.transactionDate ?? "").localeCompare(String(left.transactionDate ?? "")))) {
            const row = node("tr");
            for (const value of [
                entry.transactionDate || "—",
                entry.item,
                entry.category,
                entry.transactionType + (entry.recurring ? ` · ${entry.cadence || "recurring"}` : ""),
                formatAmount(Number(entry.amount || 0), entry.currency || "USD"),
                entry.project || "Unassigned",
            ]) {
                const cell = node("td");
                cell.textContent = value;
                row.append(cell);
            }
            elements.ledgerTableBody.append(row);
        }
    }

    function updateLedgerFilters() {
        const months = deriveLedgerMonthOptions(snapshot.ledgerEntries);
        ledgerState.month = replaceOptions($("#ledger-month-filter"), ledgerState.month, months, {
            all: "All months",
        });
        const currencies = [
            "all",
            ...[...new Set(snapshot.ledgerEntries.map((entry) => String(entry.currency || "USD").toUpperCase()))].sort(compareCurrencyCode),
        ];
        ledgerState.currency = replaceOptions($("#ledger-currency-filter"), ledgerState.currency, currencies, {
            all: "All currencies",
        });
        const categories = [
            "all",
            ...new Set(snapshot.ledgerEntries.map((entry) => entry.category || "Uncategorized")),
        ];
        ledgerState.category = replaceOptions($("#ledger-category-filter"), ledgerState.category, categories, {
            all: "All categories",
        });
    }

    function renderHandoffs() {
        elements.handoffList.replaceChildren();
        if (!snapshot.handoffs.length) {
            elements.handoffList.append(emptyState("No handoffs yet. Capture one verified checkpoint before switching agents."));
            return;
        }
        for (const handoff of [...snapshot.handoffs].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))) {
            const card = node("article", "card handoff-card");
            const header = node("div", "handoff-card-header");
            header.append(
                textNode("h3", handoff.summary),
                pill(`${handoff.sourceAgent} → ${handoff.targetAgent}`, "badge-neutral"),
            );
            const metadata = node("p", "muted mono");
            metadata.textContent = `${handoff.gitBranch || "branch unknown"} @ ${handoff.gitCommit ? handoff.gitCommit.slice(0, 12) : "commit unknown"} · ${relativeTime(handoff.updatedAt)}`;
            const grid = node("div", "handoff-grid");
            grid.append(
                bulletSection("Verified outcomes", handoff.verifiedOutcomes),
                bulletSection("Open risks / drift", handoff.openRisksOrDrift),
            );
            const next = node("div", "handoff-next");
            next.append(textNode("strong", "Single next action"), textNode("span", handoff.singleNextAction));
            const actions = node("div", "button-row");
            actions.append(
                actionButton("Copy Markdown", "button button-secondary button-small", () =>
                    runAction(async () => {
                        await copyText(handoffMarkdown(handoff));
                        showToast("Handoff Markdown copied.");
                    })),
                actionButton("Resume in Copilot", "button button-primary button-small", () =>
                    runAction(() => steer("resume_handoff", { id: handoff.id }))),
                actionButton("Sync to XMemo MCP", "button button-secondary button-small", () =>
                    runAction(() => steer("sync_handoff", { id: handoff.id }))),
            );
            card.append(header, metadata, grid, next, actions);
            elements.handoffList.append(card);
        }
    }

    function bulletSection(title, values) {
        const section = node("div");
        section.append(textNode("h4", title));
        const list = node("ul");
        for (const value of values.length ? values : ["None recorded"]) {
            const item = node("li");
            item.textContent = value;
            list.append(item);
        }
        section.append(list);
        return section;
    }

    function filterTodos() {
        const search = todoState.search.toLowerCase();
        const focused = todoState.status === "focus"
            ? new Set(focusTodos(snapshot.todos).map((todo) => todo.id))
            : null;
        return snapshot.todos.filter((todo) => {
            const searchable = [todo.title, todo.description, todo.project, ...todo.tags].join(" ").toLowerCase();
            return (!search || searchable.includes(search))
                && (!focused || focused.has(todo.id))
                && (todoState.status === "all" || todoState.status === "focus" || todo.status === todoState.status)
                && (todoState.priority === "all" || todo.priority === todoState.priority)
                && (todoState.project === "all" || todo.project === todoState.project)
                && (todoState.tag === "all" || todo.tags.includes(todoState.tag));
        });
    }

    function updateTodoFilterOptions() {
        todoState.project = replaceOptions(
            $("#todo-project-filter"),
            todoState.project,
            ["all", ...new Set(snapshot.todos.map((todo) => todo.project).filter(Boolean))],
            { all: "All projects" },
        );
        todoState.tag = replaceOptions(
            $("#todo-tag-filter"),
            todoState.tag,
            ["all", ...new Set(snapshot.todos.flatMap((todo) => todo.tags))],
            { all: "All tags" },
        );
    }

    function focusTodos(todos) {
        return todos
            .filter((todo) => todo.status !== "completed")
            .sort((left, right) => {
                const score = (todo) =>
                    (todo.status === "blocked" ? 80 : 0)
                    + (todo.priority === "P0" ? 50 : todo.priority === "P1" ? 30 : 10)
                    + (todo.dueAt && todo.dueAt <= new Date().toISOString().slice(0, 10) ? 40 : 0);
                return score(right) - score(left);
            })
            .slice(0, 6);
    }

    function filteredLedgerEntries() {
        const search = ledgerState.search.toLowerCase();
        return snapshot.ledgerEntries.filter((entry) => {
            const searchable = [entry.item, entry.category, entry.merchant, entry.project, entry.note].join(" ").toLowerCase();
            const entryCurrency = String(entry.currency || "USD").toUpperCase();
            return (!ledgerState.month || ledgerState.month === "all" || entry.transactionDate?.startsWith(ledgerState.month))
                && (ledgerState.currency === "all" || entryCurrency === ledgerState.currency)
                && (ledgerState.category === "all" || entry.category === ledgerState.category)
                && (!search || searchable.includes(search));
        });
    }

    function handoffMarkdown(handoff) {
        return [
            "# Cross-Agent Handoff",
            "",
            `- **Summary:** ${handoff.summary}`,
            `- **Source agent:** ${handoff.sourceAgent}`,
            `- **Target agent:** ${handoff.targetAgent}`,
            `- **Git:** \`${handoff.gitBranch || "unknown"} @ ${handoff.gitCommit || "unknown"}\``,
            "",
            "## Verified outcomes",
            ...(handoff.verifiedOutcomes.length ? handoff.verifiedOutcomes.map((item) => `- ${item}`) : ["- None recorded"]),
            "",
            "## Open risks / drift",
            ...(handoff.openRisksOrDrift.length ? handoff.openRisksOrDrift.map((item) => `- ${item}`) : ["- None recorded"]),
            "",
            `## Single next action\n\n${handoff.singleNextAction}`,
            "",
        ].join("\n");
    }

    function openDecisionDialog(record = null, kind = "decision") {
        const form = $("#decision-form");
        form.reset();
        const selectedKind = record?.kind ?? kind;
        form.elements.id.value = record?.id ?? "";
        form.elements.kind.value = selectedKind;
        form.elements.status.value = record?.status ?? (selectedKind === "constraint" ? "active" : "proposed");
        form.elements.title.value = record?.title ?? "";
        form.elements.rationale.value = record?.rationale ?? "";
        form.elements.refs.value = record?.refs?.join("\n") ?? "";
        form.elements.tags.value = record?.tags?.join(", ") ?? "";
        $("#decision-dialog-title").textContent = record?.id ? `Edit ${record.kind}` : `New ${selectedKind === "constraint" ? "Constraint" : "Decision"}`;
        dialogByName("decision-dialog").showModal();
    }

    function openWorkingStateDialog() {
        const form = $("#working-state-form");
        const working = snapshot.workingState;
        form.elements.currentTask.value = working.currentTask;
        form.elements.nextAction.value = working.nextAction;
        form.elements.blockedReason.value = working.blockedReason;
        form.elements.gitBranch.value = snapshot.project.gitBranch;
        form.elements.gitCommit.value = snapshot.project.gitCommit;
        dialogByName("working-state-dialog").showModal();
    }

    function openTodoDialog() {
        const form = $("#todo-form");
        form.reset();
        form.elements.status.value = "open";
        form.elements.priority.value = "P2";
        form.elements.project.value = snapshot.project.displayName;
        dialogByName("todo-dialog").showModal();
    }

    function openLedgerDialog() {
        const form = $("#ledger-form");
        form.reset();
        form.elements.currency.value = "USD";
        form.elements.transactionDate.value = new Date().toISOString().slice(0, 10);
        form.elements.transactionType.value = "expense";
        form.elements.project.value = snapshot.project.displayName;
        dialogByName("ledger-dialog").showModal();
    }

    function openHandoffDialog() {
        const form = $("#handoff-form");
        form.reset();
        form.elements.gitBranch.value = snapshot.project.gitBranch;
        form.elements.gitCommit.value = snapshot.project.gitCommit;
        form.elements.sourceAgent.value = "GitHub Copilot";
        form.elements.targetAgent.value = "GitHub Copilot";
        dialogByName("handoff-dialog").showModal();
    }

    function formObject(form) {
        return Object.fromEntries(new FormData(form).entries());
    }

    function lines(value) {
        return String(value ?? "").split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    }

    function commaList(value) {
        return String(value ?? "").split(",").map((item) => item.trim()).filter(Boolean);
    }

    async function copyText(value) {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(value);
            return;
        }
        const area = document.createElement("textarea");
        area.value = value;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.append(area);
        area.select();
        document.execCommand("copy");
        area.remove();
    }

    function replaceOptions(select, current, values, labels = {}) {
        select.replaceChildren();
        for (const value of values) {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = labels[value] ?? value;
            select.append(option);
        }
        const resolved = values.includes(current) ? current : values[0];
        select.value = resolved;
        return resolved;
    }

    function actionButton(label, className, handler) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = className;
        button.textContent = label;
        button.addEventListener("click", handler);
        return button;
    }

    function pill(label, className) {
        const span = node("span", className ? `status-pill ${className}` : "tag");
        span.textContent = label;
        return span;
    }

    function tagRow(values) {
        const row = node("div", "tag-row");
        for (const value of values) {
            const tag = node("span", "tag");
            tag.textContent = value;
            row.append(tag);
        }
        return row;
    }

    function emptyState(message) {
        const element = node("div", "empty-state");
        element.textContent = message;
        return element;
    }

    function node(tagName, className = "") {
        const element = document.createElement(tagName);
        if (className) element.className = className;
        return element;
    }

    function textNode(tagName, value) {
        const element = node(tagName);
        element.textContent = value;
        return element;
    }

    function prettyStatus(value) {
        return String(value).replaceAll("_", " ");
    }

    function setText(element, value, fallback = "—") {
        element.textContent = String(value ?? "").trim() || fallback;
    }

    function relativeTime(value) {
        if (!value) return "not updated";
        const timestamp = new Date(value).getTime();
        if (!Number.isFinite(timestamp)) return "unknown time";
        const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
        if (seconds < 60) return "just now";
        if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
        if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
        return `${Math.floor(seconds / 86400)}d ago`;
    }

    function showToast(message) {
        elements.toast.textContent = message;
        elements.toast.classList.add("is-visible");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => elements.toast.classList.remove("is-visible"), 2600);
    }

    async function runAction(action) {
        try {
            await action();
        } catch (error) {
            showToast(error.message || "Canvas action failed.");
        }
    }

    function dialogByName(name) {
        const dialog = document.getElementById(name);
        if (!(dialog instanceof HTMLDialogElement)) throw new Error("Dialog is unavailable.");
        return dialog;
    }

    for (const button of document.querySelectorAll("[data-tab]")) {
        button.addEventListener("click", () =>
            runAction(() => mutate("switch_tab", { tab: button.dataset.tab })));
    }

    for (const button of document.querySelectorAll("[data-open-dialog]")) {
        button.addEventListener("click", () => {
            if (button.dataset.openDialog === "decision-dialog") {
                openDecisionDialog(null, button.dataset.kind);
            } else if (button.dataset.openDialog === "todo-dialog") {
                openTodoDialog();
            } else if (button.dataset.openDialog === "ledger-dialog") {
                openLedgerDialog();
            } else if (button.dataset.openDialog === "handoff-dialog") {
                openHandoffDialog();
            }
        });
    }

    for (const button of document.querySelectorAll("[data-close-dialog]")) {
        button.addEventListener("click", () => button.closest("dialog")?.close());
    }

    for (const dialog of document.querySelectorAll("dialog")) {
        dialog.addEventListener("click", (event) => {
            if (event.target === dialog) dialog.close();
        });
    }

    $("#edit-working-state-button").addEventListener("click", openWorkingStateDialog);
    $("#audit-repo-button").addEventListener("click", () =>
        runAction(() => steer("audit_decisions")));
    $("#sync-xmemo-button").addEventListener("click", () =>
        runAction(() => steer("sync_workspace")));
    $("#analyze-ledger-button").addEventListener("click", () =>
        runAction(() => steer("analyze_ledger")));
    $("#sync-ledger-button").addEventListener("click", () =>
        runAction(() => steer("sync_ledger")));

    $("#working-state-form").addEventListener("submit", (event) => {
        event.preventDefault();
        runAction(async () => {
            await mutate("update_working_state", formObject(event.currentTarget));
            dialogByName("working-state-dialog").close();
            showToast("Working state saved locally.");
        });
    });

    $("#decision-form").addEventListener("submit", (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = formObject(form);
        runAction(async () => {
            await mutate("upsert_decision", {
                id: values.id || undefined,
                kind: values.kind,
                status: values.status,
                title: values.title,
                rationale: values.rationale,
                refs: lines(values.refs),
                tags: commaList(values.tags),
                source: "Local Artifact",
            });
            dialogByName("decision-dialog").close();
            showToast("Project record saved locally.");
        });
    });

    $("#todo-form").addEventListener("submit", (event) => {
        event.preventDefault();
        const values = formObject(event.currentTarget);
        runAction(async () => {
            await mutate("upsert_todo", {
                title: values.title,
                description: values.description,
                status: values.status,
                priority: values.priority,
                ...(values.dueAt ? { dueAt: values.dueAt } : {}),
                project: values.project,
                tags: commaList(values.tags),
                blockedReason: values.blockedReason,
                linkedDecisionIds: [],
                source: "Local Artifact",
            });
            dialogByName("todo-dialog").close();
            showToast("TODO saved locally.");
        });
    });

    $("#ledger-form").addEventListener("submit", (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = formObject(form);
        runAction(async () => {
            await mutate("add_ledger_entry", {
                item: values.item,
                merchant: values.merchant,
                amount: values.amount,
                currency: values.currency,
                ...(values.transactionDate ? { transactionDate: values.transactionDate } : {}),
                transactionType: values.transactionType,
                category: values.category || "Uncategorized",
                paymentMethod: values.paymentMethod,
                recurring: form.elements.recurring.checked,
                cadence: values.cadence,
                project: values.project,
                note: values.note,
                source: "Local Artifact",
            });
            dialogByName("ledger-dialog").close();
            showToast("Ledger entry saved locally.");
        });
    });

    $("#handoff-form").addEventListener("submit", (event) => {
        event.preventDefault();
        const values = formObject(event.currentTarget);
        runAction(async () => {
            await mutate("record_handoff", {
                summary: values.summary,
                verifiedOutcomes: lines(values.verifiedOutcomes),
                openRisksOrDrift: lines(values.openRisksOrDrift),
                singleNextAction: values.singleNextAction,
                gitBranch: values.gitBranch,
                gitCommit: values.gitCommit,
                sourceAgent: values.sourceAgent,
                targetAgent: values.targetAgent,
                source: "Local Artifact",
            });
            dialogByName("handoff-dialog").close();
            showToast("Verified checkpoint saved locally.");
        });
    });

    $("#todo-search").addEventListener("input", (event) => {
        todoState.search = event.target.value;
        renderTodos();
    });
    $("#todo-status-filter").addEventListener("change", (event) => {
        todoState.status = event.target.value;
        renderTodos();
    });
    $("#todo-priority-filter").addEventListener("change", (event) => {
        todoState.priority = event.target.value;
        renderTodos();
    });
    $("#todo-project-filter").addEventListener("change", (event) => {
        todoState.project = event.target.value;
        renderTodos();
    });
    $("#todo-tag-filter").addEventListener("change", (event) => {
        todoState.tag = event.target.value;
        renderTodos();
    });
    for (const button of document.querySelectorAll("[data-todo-layout]")) {
        button.addEventListener("click", () => {
            todoState.layout = button.dataset.todoLayout;
            renderTodoLayoutButtons();
            renderTodos();
        });
    }
    $("#ledger-month-filter").addEventListener("change", (event) => {
        ledgerState.month = event.target.value;
        renderLedger();
    });
    $("#ledger-currency-filter").addEventListener("change", (event) => {
        ledgerState.currency = event.target.value;
        renderLedger();
    });
    $("#ledger-category-filter").addEventListener("change", (event) => {
        ledgerState.category = event.target.value;
        renderLedger();
    });
    $("#ledger-search").addEventListener("input", (event) => {
        ledgerState.search = event.target.value;
        renderLedger();
    });

    function renderTodoLayoutButtons() {
        for (const button of document.querySelectorAll("[data-todo-layout]")) {
            button.classList.toggle("is-active", button.dataset.todoLayout === todoState.layout);
        }
    }

    async function start() {
        renderTodoLayoutButtons();
        $("#todo-status-filter").value = "all";
        const initial = await requestJson("/api/state");
        applySnapshot(initial.snapshot);
        if (new URL(window.location.href).searchParams.has("preview")) return;
        const events = new EventSource(`/events?token=${encodeURIComponent(token)}`);
        events.addEventListener("state", (event) => {
            try {
                applySnapshot(JSON.parse(event.data));
            } catch {
                showToast("Canvas received an unreadable state update.");
            }
        });
        events.addEventListener("error", () => {
            showToast("Live updates reconnecting…");
        });
    }

    start().catch((error) => showToast(error.message || "XMemo Workspace could not start."));
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
    bootCanvasApp();
}
