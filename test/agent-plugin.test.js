import assert from "node:assert/strict";
import test from "node:test";

import {
  loadAgentPluginState,
  validateAgentPluginState,
} from "../scripts/check-agent-plugin.mjs";

test("XMemo standalone Agent Plugin satisfies all Copilot Canvas, OAuth, and layout gates", async () => {
  const state = await loadAgentPluginState();
  assert.deepEqual(validateAgentPluginState(state), []);
  assert.equal(state.manifest.version, "1.0.0");
  assert.equal(state.manifest.version, state.packageJson.version);
  assert.equal(state.manifest.name, "xmemo");
  assert.equal(state.manifest.repository, "https://github.com/yonro/xmemo-copilot");
  assert.equal(state.manifest.homepage, "https://github.com/yonro/xmemo-copilot#readme");
  assert.deepEqual(state.manifest.keywords, [
    "canvas",
    "copilot-canvas",
    "project-workspace",
    "todo-board",
    "handoff",
    "adr",
    "ledger",
    "mcp",
    "xmemo",
  ]);
  assert.deepEqual(state.manifest.extensions, {
    "com.github.copilot": { logo: "assets/preview.png" },
  });
  assert.deepEqual(
    state.mcpConfig.mcpServers.xmemo,
    {
      type: "streamable-http",
      url: "https://xmemo.dev/mcp",
      headers: { "X-Memory-OS-Agent-ID": "github-copilot" },
    },
  );
  assert.deepEqual(
    state.skills.map((skill) => skill.name).sort(),
    [
      "xmemo-cross-agent-handoff",
      "xmemo-decision-audit",
      "xmemo-workspace-canvas",
    ],
  );
  const entry = state.extensionFiles.find((file) => file.relativePath === "extension.mjs");
  assert.ok(entry?.content.includes("@microsoft/copilot-sdk/extension"));
  assert.ok(entry?.content.includes("@github/copilot-sdk/extension"));
});

test("XMemo Agent Plugin validation rejects manifests, credentials, non-literal imports, and Canvas drift", async () => {
  const state = structuredClone(await loadAgentPluginState());
  state.manifest.name = "XMemo";
  state.manifest.keywords.push("Agent_Memory");
  state.manifest.version = "0.0.1";
  state.manifest.repository = "https://github.com/yonro/memory-os-cli";
  state.manifest.extensions["com.github.copilot"].logo = "assets/missing.png";
  state.mcpConfig.mcpServers.xmemo.type = "stdio";
  state.mcpConfig.mcpServers.xmemo.headers.Authorization = "Bearer secret-value";
  state.mcpConfig.mcpServers.xmemo.headers["X-API-Key"] = "embedded-api-key";
  state.mcpConfig.mcpServers.xmemo.env = { XMEMO_KEY: "not-for-a-repository" };
  const entry = state.extensionFiles.find((file) => file.relativePath === "extension.mjs");
  entry.content += "\nconst target = '@github/copilot-sdk/extension'; await import(target);\nconsole.log('do not corrupt stdio');\n";
  const html = state.extensionFiles.find((file) => file.relativePath === "ui/index.html");
  html.content = html.content.replace('<select id="ledger-month-filter">', '<input id="ledger-month-filter" type="month">');

  const errors = validateAgentPluginState(state);

  assert.ok(errors.some((error) => error.includes("lowercase Agent Plugin identifier")));
  assert.ok(errors.some((error) => error.includes("lowercase and hyphenated")));
  assert.ok(errors.some((error) => error.includes("must match package.json")));
  assert.ok(errors.some((error) => error.includes("https://github.com/yonro/xmemo-copilot")));
  assert.ok(errors.some((error) => error.includes("streamable-http")));
  assert.ok(errors.some((error) => error.includes("must not contain credentials or secrets")));
  assert.ok(errors.some((error) => error.includes("must not embed credential, token")));
  assert.ok(errors.some((error) => error.includes("logo must be assets/preview.png")));
  assert.ok(errors.some((error) => error.includes("literal string specifiers")));
  assert.ok(errors.some((error) => error.includes("must not call console.log")));
  assert.ok(errors.some((error) => error.includes("locale-neutral <select id=\"ledger-month-filter\">")));
});
