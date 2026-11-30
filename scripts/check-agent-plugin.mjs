import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pluginRelativePath = path.join("plugins", "xmemo");
const pluginSchema = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
const mcpSchema = "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json";
const expectedRepoUrl = "https://github.com/yonro/xmemo-copilot";
const expectedHomepageUrl = "https://github.com/yonro/xmemo-copilot#readme";
const expectedMcpUrl = "https://xmemo.dev/mcp";
const expectedAttributionHeader = "X-Memory-OS-Agent-ID";
const expectedAttributionValue = "github-copilot";
const maxAssetBytes = 5 * 1024 * 1024;

const requiredManifestKeys = [
  "name",
  "version",
  "description",
  "author",
  "homepage",
  "repository",
  "license",
  "keywords",
  "extensions",
];
const allowedManifestKeys = new Set(["$schema", ...requiredManifestKeys]);
const expectedKeywords = [
  "canvas",
  "copilot-canvas",
  "project-workspace",
  "todo-board",
  "handoff",
  "adr",
  "ledger",
  "mcp",
  "xmemo",
];
const expectedSkillNames = [
  "xmemo-workspace-canvas",
  "xmemo-cross-agent-handoff",
  "xmemo-decision-audit",
];
const requiredCanvasFiles = [
  "extension.mjs",
  "extension-runtime.mjs",
  "store.mjs",
  "server.mjs",
  "ui/index.html",
  "ui/styles.css",
  "ui/app.js",
];
const requiredActions = [
  "get_snapshot",
  "hydrate_from_xmemo",
  "update_working_state",
  "upsert_decision",
  "upsert_todo",
  "set_todo_status",
  "add_ledger_entry",
  "record_handoff",
  "switch_tab",
];
const allowedPluginTopEntries = new Set([
  "LICENSE",
  "README.md",
  "assets",
  "com.github.copilot",
  "mcp.json",
  "plugin.json",
  "skills",
]);
const allowedRemoteServerKeys = new Set(["type", "url", "headers"]);
const credentialHeaderNames = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "api-key",
  "x-api-key",
  "x-api-token",
  "x-auth-token",
  "x-access-token",
  "access-token",
]);

export async function loadAgentPluginState(root = repositoryRoot) {
  const pluginRoot = path.join(root, pluginRelativePath);
  const extensionRoot = path.join(
    pluginRoot,
    "com.github.copilot",
    "extensions",
    "xmemo-workspace",
  );
  const [
    packageJson,
    changelogMarkdown,
    manifest,
    mcpConfig,
    readmeMarkdown,
    licenseText,
    rootLicense,
  ] = await Promise.all([
    readJson(path.join(root, "package.json")),
    fs.readFile(path.join(root, "CHANGELOG.md"), "utf8"),
    readJson(path.join(pluginRoot, "plugin.json")),
    readJson(path.join(pluginRoot, "mcp.json")),
    fs.readFile(path.join(pluginRoot, "README.md"), "utf8"),
    fs.readFile(path.join(pluginRoot, "LICENSE"), "utf8"),
    fs.readFile(path.join(root, "LICENSE"), "utf8"),
  ]);

  const pluginLayoutIssues = await inspectPluginLayout(pluginRoot);
  const skills = await loadSkills(path.join(pluginRoot, "skills"));
  const extensionFiles = await loadExtensionFiles(extensionRoot);
  const extensionSyntaxErrors = [];
  for (const file of extensionFiles.filter((entry) => /\.(?:mjs|js)$/.test(entry.relativePath))) {
    const check = spawnSync(process.execPath, ["--check", file.absolutePath], {
      encoding: "utf8",
    });
    if (check.status !== 0) {
      extensionSyntaxErrors.push(
        `${file.relativePath}: ${(check.stderr || check.stdout || `exit ${check.status}`).trim()}`,
      );
    }
  }

  let previewBytes = null;
  try {
    previewBytes = await fs.readFile(path.join(pluginRoot, "assets", "preview.png"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  return {
    packageJson,
    changelogMarkdown,
    manifest,
    mcpConfig,
    readmeMarkdown,
    licenseText,
    rootLicense,
    pluginLayoutIssues,
    skills,
    extensionRoot,
    extensionFiles,
    extensionSyntaxErrors,
    previewBytes,
  };
}

export function validateAgentPluginState(state) {
  const errors = [];
  const fail = (message) => errors.push(message);
  const {
    packageJson,
    changelogMarkdown = "",
    manifest,
    mcpConfig,
    readmeMarkdown,
    licenseText,
    rootLicense,
    pluginLayoutIssues = [],
    skills = [],
    extensionFiles = [],
    extensionSyntaxErrors = [],
    previewBytes,
  } = state;

  validateManifest({ packageJson, changelogMarkdown, manifest, fail });
  validateMcpConfig({ mcpConfig, fail });
  validateSkills({ skills, fail });
  validateExtension({ extensionFiles, extensionSyntaxErrors, fail });
  validatePreview({ previewBytes, fail });

  for (const issue of pluginLayoutIssues) {
    fail(issue);
  }

  if (licenseText !== rootLicense || !licenseText?.startsWith("MIT License")) {
    fail("plugins/xmemo/LICENSE must match the repository MIT license.");
  }

  const requiredReadmeTerms = [
    packageJson.version,
    expectedRepoUrl,
    "plugins/xmemo",
    "local",
    "zero XMemo account",
    "Project Workspace",
    "TODO",
    "Ledger",
    "Handoff",
    expectedMcpUrl,
    "OAuth",
    "canvas",
    "ADR",
    "<immutable-ref>",
    "<40-char-commit-sha>",
  ];
  for (const term of requiredReadmeTerms) {
    if (!readmeMarkdown.includes(term)) {
      fail(`plugins/xmemo/README.md must include "${term}".`);
    }
  }

  return errors;
}

export async function verifyLiveRefShaConsistency({
  repo = "yonro/xmemo-copilot",
  pluginPath = "plugins/xmemo",
  ref,
  sha,
  expectedVersion,
}) {
  const errors = [];
  if (!ref || typeof ref !== "string") {
    errors.push("Live Gate 5 requires a non-empty git ref.");
    return errors;
  }
  if (!/^[0-9a-f]{40}$/.test(sha ?? "")) {
    errors.push(`Live Gate 5 requires a lowercase 40-char commit SHA (received "${String(sha)}").`);
    return errors;
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "xmemo-copilot-gate5-"));
  try {
    const runGit = (args) =>
      spawnSync("git", args, { cwd: tempDir, encoding: "utf8", timeout: 45_000 });

    if (runGit(["init", "--quiet"]).status !== 0) {
      errors.push("Failed to initialize temporary git repository for Gate 5.");
      return errors;
    }
    if (runGit(["remote", "add", "origin", `https://github.com/${repo}.git`]).status !== 0) {
      errors.push(`Failed to configure origin remote https://github.com/${repo}.git.`);
      return errors;
    }
    const fetchResult = runGit(["fetch", "--depth=1", "origin", ref]);
    if (fetchResult.status !== 0) {
      errors.push(`Failed to fetch ref "${ref}" from ${repo}: ${(fetchResult.stderr || fetchResult.stdout).trim()}`);
      return errors;
    }
    const revParse = runGit(["rev-parse", "FETCH_HEAD^{commit}"]);
    const resolvedSha = revParse.stdout.trim();
    if (revParse.status !== 0 || resolvedSha !== sha) {
      errors.push(`Gate 5 ref/sha mismatch: ref "${ref}" resolved to "${resolvedSha}", expected "${sha}".`);
      return errors;
    }
    const showManifest = runGit(["show", `FETCH_HEAD:${pluginPath}/plugin.json`]);
    if (showManifest.status !== 0) {
      errors.push(`Gate 5 missing ${pluginPath}/plugin.json at ${sha}.`);
      return errors;
    }
    const remoteManifest = JSON.parse(showManifest.stdout);
    if (remoteManifest.name !== "xmemo") {
      errors.push(`Gate 5 remote plugin.json name "${remoteManifest.name}" must be "xmemo".`);
    }
    if (expectedVersion && remoteManifest.version !== expectedVersion) {
      errors.push(`Gate 5 remote plugin.json version "${remoteManifest.version}" must match "${expectedVersion}".`);
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
  return errors;
}

export async function checkAgentPlugin(root = repositoryRoot, liveOptions = null) {
  const state = await loadAgentPluginState(root);
  const errors = validateAgentPluginState(state);
  if (liveOptions?.ref || liveOptions?.sha) {
    errors.push(
      ...(await verifyLiveRefShaConsistency({
        ref: liveOptions.ref,
        sha: liveOptions.sha,
        expectedVersion: state.packageJson.version,
      })),
    );
  }
  return errors;
}

function validateManifest({ packageJson, changelogMarkdown, manifest, fail }) {
  for (const key of Object.keys(manifest)) {
    if (!allowedManifestKeys.has(key)) {
      fail(`plugin.json contains unsupported Agent Plugins 1.0 field "${key}".`);
    }
  }
  for (const key of ["$schema", ...requiredManifestKeys]) {
    if (!(key in manifest)) fail(`plugin.json is missing field "${key}".`);
  }
  if (manifest.$schema !== pluginSchema) {
    fail(`plugin.json must target ${pluginSchema}.`);
  }
  if (manifest.name !== "xmemo" || !isAgentPluginName(manifest.name)) {
    fail('plugin.json name must be the lowercase Agent Plugin identifier "xmemo".');
  }
  if (typeof manifest.version !== "string" || !isSemver(manifest.version)) {
    fail("plugin.json version must be an exact semantic version.");
  }
  if (manifest.version !== packageJson.version) {
    fail(`plugin.json version ${manifest.version ?? "missing"} must match package.json ${packageJson.version}.`);
  }
  if (changelogMarkdown && !new RegExp(`^## \\[${escapeRegExp(packageJson.version)}\\]`, "m").test(changelogMarkdown)) {
    fail(`CHANGELOG.md must document release heading ## [${packageJson.version}].`);
  }
  if (!isNonEmptyString(manifest.description) || manifest.description.length > 500) {
    fail("plugin.json description must be a non-empty string of at most 500 characters.");
  }
  if (!/Copilot canvas|Copilot canvases/i.test(manifest.description) ||
      !/Project Workspace|project workspace/i.test(manifest.description) ||
      !/handoff/i.test(manifest.description)) {
    fail("plugin.json description must identify concrete Copilot Canvas, project, and handoff value.");
  }
  validateAuthor(manifest.author, fail);
  if (manifest.author?.name !== "yonro" || manifest.author?.url !== "https://github.com/yonro") {
    fail("plugin.json author must identify yonro at https://github.com/yonro.");
  }
  if (manifest.repository !== expectedRepoUrl) {
    fail(`plugin.json repository must be ${expectedRepoUrl}.`);
  }
  if (manifest.homepage !== expectedHomepageUrl) {
    fail(`plugin.json homepage must be ${expectedHomepageUrl}.`);
  }
  if (manifest.license !== packageJson.license) {
    fail(`plugin.json license must match package.json (${packageJson.license}).`);
  }
  validateKeywords(manifest.keywords, fail);
  if (JSON.stringify(manifest.keywords) !== JSON.stringify(expectedKeywords)) {
    fail(`plugin.json keywords must be ${JSON.stringify(expectedKeywords)}.`);
  }
  if (manifest.extensions?.["com.github.copilot"]?.logo !== "assets/preview.png") {
    fail('plugin.json extensions["com.github.copilot"].logo must be assets/preview.png.');
  }
  if (Object.keys(manifest.extensions?.["com.github.copilot"] ?? {}).some((key) => key !== "logo")) {
    fail("plugin.json com.github.copilot extension metadata must only declare logo.");
  }
}

function validateMcpConfig({ mcpConfig, fail }) {
  const mcpKeys = Object.keys(mcpConfig);
  if (mcpKeys.length !== 2 || !mcpKeys.includes("$schema") || !mcpKeys.includes("mcpServers")) {
    fail("mcp.json must contain only the $schema and mcpServers top-level fields.");
  }
  if (mcpConfig.$schema !== mcpSchema) {
    fail(`mcp.json must target ${mcpSchema}.`);
  }
  const serverNames = Object.keys(mcpConfig.mcpServers ?? {});
  if (serverNames.length !== 1 || serverNames[0] !== "xmemo") {
    fail('mcp.json must define exactly one MCP server named "xmemo".');
  }
  const server = mcpConfig.mcpServers?.xmemo;
  for (const key of Object.keys(server ?? {})) {
    if (!allowedRemoteServerKeys.has(key)) {
      fail(`mcp.json server field "${key}" is not allowed for remote Streamable HTTP.`);
    }
  }
  if (server?.type !== "streamable-http") {
    fail("The xmemo MCP server must use streamable-http.");
  }
  if (server?.url !== expectedMcpUrl) {
    fail(`mcp.json server URL must be ${expectedMcpUrl}.`);
  }
  validateRemoteHeaders(server?.headers, fail);
  if (containsCredentialSyntax(JSON.stringify(mcpConfig))) {
    fail("mcp.json must not embed credential, token, API-key, or environment-secret syntax.");
  }
}

function validateSkills({ skills, fail }) {
  const names = skills.map((skill) => skill.name).sort();
  if (JSON.stringify(names) !== JSON.stringify([...expectedSkillNames].sort())) {
    fail(`plugins/xmemo/skills must contain exactly ${expectedSkillNames.join(", ")}.`);
  }
  for (const skill of skills) {
    const frontmatter = skill.markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!frontmatter) {
      fail(`${skill.relativePath} must contain YAML frontmatter.`);
      continue;
    }
    const name = frontmatter[1].match(/^name:\s*(.+?)\s*$/m)?.[1];
    const description = frontmatter[1].match(/^description:\s*(.+?)\s*$/m)?.[1];
    if (name !== skill.name) {
      fail(`${skill.relativePath} frontmatter name must match its directory "${skill.name}".`);
    }
    if (!description || description.length > 1024) {
      fail(`${skill.relativePath} description must be a concise non-empty string of at most 1024 characters.`);
    }
    for (const reference of skill.markdown.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
      const target = reference[1];
      if (/^(?:https?:|#|mailto:)/.test(target)) continue;
      const decoded = decodeURIComponent(target.split("#", 1)[0]);
      if (!skill.files.has(decoded)) {
        fail(`${skill.relativePath} references missing local file "${target}".`);
      }
    }
  }
}

function validateExtension({ extensionFiles, extensionSyntaxErrors, fail }) {
  const fileMap = new Map(extensionFiles.map((file) => [file.relativePath, file.content]));
  for (const required of requiredCanvasFiles) {
    if (!fileMap.has(required)) {
      fail(`Canvas extension is missing ${required}.`);
    }
  }
  for (const syntaxError of extensionSyntaxErrors) {
    fail(`Canvas extension syntax error: ${syntaxError}`);
  }
  const entrypoint = fileMap.get("extension.mjs") ?? "";
  if (!entrypoint.includes("@microsoft/copilot-sdk/extension") ||
      !entrypoint.includes("@github/copilot-sdk/extension")) {
    fail("Canvas extension.mjs must resolve both @microsoft/copilot-sdk/extension and @github/copilot-sdk/extension.");
  }
  for (const match of entrypoint.matchAll(/\bimport\s*\(\s*([^)]+?)\s*\)/g)) {
    const specifier = match[1].trim();
    if (!/^["'][^"']+["']$/.test(specifier)) {
      fail(`Canvas extension.mjs must use literal string specifiers in dynamic import(), found ${specifier}.`);
    }
  }
  for (const symbol of ["joinSession", "createCanvas", "CanvasError"]) {
    if (!entrypoint.includes(symbol)) fail(`Canvas extension.mjs must use ${symbol}.`);
  }
  const runtime = fileMap.get("extension-runtime.mjs") ?? "";
  for (const action of requiredActions) {
    if (!new RegExp(`name:\\s*["']${action}["']`).test(runtime)) {
      fail(`Canvas extension is missing required action "${action}".`);
    }
    const actionPattern = new RegExp(
      `name:\\s*["']${action}["'][\\s\\S]{0,1200}?inputSchema:[\\s\\S]{0,1800}?handler:`,
    );
    if (!actionPattern.test(runtime)) {
      fail(`Canvas action "${action}" must declare inputSchema and handler.`);
    }
  }
  if (/name:\s*["']canvas\./.test(runtime)) {
    fail("Canvas actions must not use reserved canvas. names.");
  }
  for (const [relativePath, content] of fileMap) {
    if (/\bconsole\.log\s*\(/.test(content)) {
      fail(`${relativePath} must not call console.log because extension stdout is JSON-RPC.`);
    }
  }
  const html = fileMap.get("ui/index.html") ?? "";
  if (/type=["']month["']/.test(html) || !/<select[^>]+id=["']ledger-month-filter["']/.test(html)) {
    fail("Canvas ui/index.html must use a locale-neutral <select id=\"ledger-month-filter\"> instead of <input type=\"month\">.");
  }
  const app = fileMap.get("ui/app.js") ?? "";
  if (/\.(?:innerHTML|outerHTML)\s*=/.test(app) || /insertAdjacentHTML\s*\(/.test(app)) {
    fail("Canvas UI must not inject untrusted values through HTML string APIs.");
  }
  if (!app.includes("buildCurrencyCategoryGroups")) {
    fail("Canvas ui/app.js must group Cost Ledger category bars by currency.");
  }
  const css = fileMap.get("ui/styles.css") ?? "";
  for (const token of [
    "--status-bar-color",
    "--background-color-default",
    "--border-color-default",
    "--text-color-default",
    "--text-color-muted",
    "--color-focus-outline",
    "--true-color-blue",
    "--true-color-red",
    "--font-sans",
    "--font-mono",
  ]) {
    if (!css.includes(token)) fail(`Canvas CSS must use semantic theme token ${token}.`);
  }
}

function validatePreview({ previewBytes, fail }) {
  if (!previewBytes) {
    fail("plugins/xmemo/assets/preview.png is required for the canvas listing.");
    return;
  }
  const bytes = Buffer.from(previewBytes);
  if (bytes.length > maxAssetBytes) {
    fail(`assets/preview.png exceeds 5 MiB (${bytes.length} bytes).`);
    return;
  }
  const validSignature = bytes.subarray(0, 8).equals(
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  );
  if (!validSignature || bytes.length < 33) {
    fail("assets/preview.png must be a valid PNG file.");
    return;
  }
  let offset = 8;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;
  let width = 0;
  let height = 0;
  while (offset + 12 <= bytes.length) {
    const chunkLength = bytes.readUInt32BE(offset);
    const chunkType = bytes.subarray(offset + 4, offset + 8).toString("ascii");
    const chunkDataStart = offset + 8;
    const chunkEnd = chunkDataStart + chunkLength + 4;
    if (chunkEnd > bytes.length) {
      fail("assets/preview.png has a truncated PNG chunk.");
      return;
    }
    if (chunkType === "IHDR" && chunkLength === 13) {
      sawIhdr = true;
      width = bytes.readUInt32BE(chunkDataStart);
      height = bytes.readUInt32BE(chunkDataStart + 4);
    } else if (chunkType === "IDAT" && chunkLength > 0) {
      sawIdat = true;
    } else if (chunkType === "IEND" && chunkLength === 0) {
      sawIend = true;
      break;
    }
    offset = chunkEnd;
  }
  if (!sawIhdr || !sawIdat || !sawIend) {
    fail("assets/preview.png is missing required PNG chunks (IHDR/IDAT/IEND).");
    return;
  }
  if (width < 800 || height < 450) {
    fail(`assets/preview.png must be at least 800x450 pixels (found ${width}x${height}).`);
  }
}

async function inspectPluginLayout(pluginRoot) {
  const issues = [];
  let topEntries = [];
  try {
    topEntries = await fs.readdir(pluginRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") {
      issues.push("plugins/xmemo directory is missing.");
      return issues;
    }
    throw error;
  }
  for (const entry of topEntries) {
    if (!allowedPluginTopEntries.has(entry.name)) {
      issues.push(`plugins/xmemo contains non-plugin payload entry "${entry.name}".`);
    }
  }
  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const rel = path.relative(pluginRoot, fullPath).split(path.sep).join("/");
      const stat = await fs.lstat(fullPath);
      if (stat.isSymbolicLink()) {
        issues.push(`plugins/xmemo/${rel} must not be a symbolic link.`);
        continue;
      }
      if (stat.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "test" || entry.name === "tests") {
          issues.push(`plugins/xmemo/${rel} must not bundle dev/test directories.`);
          continue;
        }
        await walk(fullPath);
      } else if (stat.isFile()) {
        if (entry.name === "package.json" || /\.test\.[cm]?js$/.test(entry.name)) {
          issues.push(`plugins/xmemo/${rel} must not bundle npm or test files.`);
        }
        if ((stat.mode & 0o111) !== 0) {
          issues.push(`plugins/xmemo/${rel} must not have executable file permissions.`);
        }
      }
    }
  }
  await walk(pluginRoot);
  return issues;
}

function validateKeywords(keywords, fail) {
  if (!Array.isArray(keywords) || keywords.length === 0 || keywords.length > 10) {
    fail("plugin.json keywords must contain between one and ten discovery terms.");
    return;
  }
  if (new Set(keywords).size !== keywords.length) {
    fail("plugin.json keywords must be unique.");
  }
  for (const keyword of keywords) {
    if (typeof keyword !== "string" || !/^[a-z0-9-]+$/.test(keyword) || keyword.length > 30) {
      fail(`plugin.json keyword "${String(keyword)}" must be lowercase and hyphenated with at most 30 characters.`);
    }
  }
}

function validateAuthor(author, fail) {
  if (!author || typeof author !== "object" || Array.isArray(author)) {
    fail("plugin.json author must be an object.");
    return;
  }
  for (const field of Object.keys(author)) {
    if (!["name", "email", "url"].includes(field)) {
      fail(`plugin.json author.${field} is not allowed.`);
    } else if (typeof author[field] !== "string") {
      fail(`plugin.json author.${field} must be a string.`);
    }
  }
  if (!isNonEmptyString(author.name)) fail("plugin.json author.name must be a non-empty string.");
  if (author.url !== undefined && !isHttpsUrl(author.url)) {
    fail("plugin.json author.url must be an HTTPS URL.");
  }
}

function validateRemoteHeaders(headers, fail) {
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) {
    fail("mcp.json must provide the non-secret Copilot attribution headers object.");
    return;
  }
  for (const [name, value] of Object.entries(headers)) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
      fail(`mcp.json header "${name}" is not a valid HTTP header name.`);
    }
    const normalizedName = name.toLowerCase();
    if (credentialHeaderNames.has(normalizedName) ||
        /(authorization|api[-_]?key|token|secret|cookie|credential)/i.test(name)) {
      fail(`mcp.json header "${name}" must not contain credentials or secrets.`);
    }
    if (typeof value !== "string" || /[\u0000-\u0008\u000A-\u001F\u007F]/.test(value)) {
      fail(`mcp.json header "${name}" must be a valid string header value.`);
    }
  }
  const entries = Object.entries(headers);
  if (entries.length !== 1 ||
      entries[0][0] !== expectedAttributionHeader ||
      entries[0][1] !== expectedAttributionValue) {
    fail(`mcp.json must contain only ${expectedAttributionHeader}: ${expectedAttributionValue}.`);
  }
}

async function loadSkills(skillsRoot) {
  let entries = [];
  try {
    entries = await fs.readdir(skillsRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const skills = [];
  for (const entry of entries.filter((item) => item.isDirectory()).sort((left, right) =>
    left.name.localeCompare(right.name))) {
    const directory = path.join(skillsRoot, entry.name);
    const markdownPath = path.join(directory, "SKILL.md");
    let markdown = "";
    try {
      markdown = await fs.readFile(markdownPath, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const files = new Set(
      (await collectPaths(directory)).map((file) =>
        path.relative(directory, file).split(path.sep).join("/")),
    );
    skills.push({
      name: entry.name,
      relativePath: `skills/${entry.name}/SKILL.md`,
      markdown,
      files,
    });
  }
  return skills;
}

async function loadExtensionFiles(extensionRoot) {
  const paths = await collectPaths(extensionRoot);
  const files = [];
  for (const absolutePath of paths) {
    const content = await fs.readFile(absolutePath, "utf8");
    files.push({
      relativePath: path.relative(extensionRoot, absolutePath).split(path.sep).join("/"),
      absolutePath,
      content,
    });
  }
  return files;
}

async function collectPaths(root) {
  const output = [];
  async function visit(directory) {
    let entries = [];
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile()) output.push(file);
    }
  }
  await visit(root);
  return output;
}

function containsCredentialSyntax(value) {
  return /\bBearer\s+\S+/i.test(value) ||
    /\$\{[^}]*(?:token|secret|key|authorization)[^}]*\}/i.test(value) ||
    /["'](?:XMEMO_KEY|MEMORY_OS_API_KEY|MEMORY_OS_MCP_TOKEN|X-API-Key|Authorization)["']/i.test(value);
}

function isAgentPluginName(name) {
  return name.length <= 64 && /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(name);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isSemver(version) {
  return /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(version);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseCliFlags(argv) {
  const options = { ref: null, sha: null };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--live-ref") options.ref = argv[index + 1] ?? "";
    if (argv[index] === "--live-sha") options.sha = argv[index + 1] ?? "";
  }
  return options;
}

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read ${path.relative(repositoryRoot, file)}: ${error.message}`, { cause: error });
  }
}

const isMain = process.argv[1] &&
  path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();

if (isMain) {
  const cliFlags = parseCliFlags(process.argv.slice(2));
  const errors = await checkAgentPlugin(repositoryRoot, cliFlags);
  if (errors.length > 0) {
    for (const error of errors) console.error(`Agent plugin validation failed: ${error}`);
    process.exitCode = 1;
  } else {
    const { packageJson } = await loadAgentPluginState();
    const suffix = cliFlags.ref && cliFlags.sha ? ` (live Gate 5 verified: ${cliFlags.ref} @ ${cliFlags.sha})` : "";
    console.log(`Agent Plugins 1.0 Canvas package is valid: xmemo@${packageJson.version}${suffix}.`);
  }
}
