# XMemo Workspace & Cross-Agent Canvas（GitHub Copilot 插件）

[English](./README.md) · [简体中文](./README_CN.md) · [插件目录 (`plugins/xmemo`)](./plugins/xmemo/README.md) · [更新日志](./CHANGELOG.md) · [隐私策略](./PRIVACY.md) · [安全策略](./SECURITY.md)

![XMemo Workspace & Cross-Agent Canvas 四视图预览](./plugins/xmemo/assets/preview.png)

**XMemo Workspace & Cross-Agent Canvas** 是一款零运行时第三方依赖、**本地优先（Local-First）** 的独立 GitHub Copilot Agent Plugin（遵循 Agent Plugins 1.0 规范）。它在 GitHub Copilot 侧边栏提供交互式工程工作台，用于沉淀经过代码验证的架构决策（ADR）、可执行 TODO 看板、多币种研发成本账本以及跨智能体交接证据包（Handoff Studio）。

- **无需注册账号即可开箱即用**：默认以本地状态文件运行（`~/.xmemo-copilot/canvas-workspaces/<workspaceKey>.json`），零外部网络请求、零遥测。
- **可选 XMemo OAuth 云端同步**：内置无凭据 `mcp.json`（`https://xmemo.dev/mcp`），仅在你需要跨 GitHub Copilot、Claude Code、Codex、ChatGPT、Cursor 同步上下文时通过浏览器 OAuth 2.1 + PKCE 授权连接。
- **纯净插件载荷**：`plugins/xmemo/` 目录仅包含运行时必需的纯净插件文件，开发校验脚本、CI 与自动化测试全部隔离在仓库根目录。

---

## 四大交互式 Copilot Canvas 视图

1. **Project & ADR（项目与架构决策工作台）**
   维护当前分支任务、唯一确定性的下一步（Single Next Action）、阻塞原因，以及关联到真实文件路径与 PR 证据的架构决策（Decisions）与工程约束（Constraints），支持一键触发仓库代码偏移审计（Audit against repo）。
2. **TODO Board（智能聚焦看板）**
   支持 Smart Focus 优先级排序、Kanban 四列看板与 List 列表切换、项目/标签/优先级过滤，以及一键将任务发送回 Copilot 当前会话执行（Work in Copilot）。
3. **Cost Ledger（多币种成本账本）**
   记录 AI Token 消耗、订阅服务与基础设施支出，**按币种独立分组展示分类横向占比条**（内置 `en-US` 标准货币格式化，避免跨币种数值互相挤压），并提供无视系统语言环境的纯英文 `YYYY-MM` 月份筛选器。
4. **Handoff Studio（跨智能体交接中心）**
   以证据包而非口头宣告的方式记录已验证成果（Verified outcomes）、未决风险或代码偏移（Open risks / drift）、精确 Git 分支/提交以及单一下一步动作，支持一键复制 Markdown 或在 Copilot 中恢复执行。

---

## 插件组件一览

| 组件 | 路径 | 说明 |
| --- | --- | --- |
| 插件清单 | `plugins/xmemo/plugin.json` | Agent Plugins 1.0 清单（`xmemo@1.0.0`） |
| 远程 MCP 配置 | `plugins/xmemo/mcp.json` | Streamable HTTP 指向 `https://xmemo.dev/mcp`（零内置密钥，OAuth 2.1 + PKCE） |
| Canvas 扩展 | `plugins/xmemo/com.github.copilot/extensions/xmemo-workspace/` | 兼容 `@microsoft/copilot-sdk/extension` 与 `@github/copilot-sdk/extension` 的双解析器本地回环服务 |
| 技能 1 | `plugins/xmemo/skills/xmemo-workspace-canvas/SKILL.md` | 打开并编排本地优先的 XMemo Workspace Canvas 及可选云端水合 |
| 技能 2 | `plugins/xmemo/skills/xmemo-cross-agent-handoff/SKILL.md` | 生成与恢复跨智能体可验证交接点 |
| 技能 3 | `plugins/xmemo/skills/xmemo-decision-audit/SKILL.md` | 将记录在案的 ADR/约束与真实仓库代码对比审计 |

---

## 安装与使用

### 在 GitHub Copilot CLI / App 中安装

```bash
copilot plugin install yonro/xmemo-copilot:plugins/xmemo
```

也可以将本仓库添加为插件源或从本地克隆路径安装：

```bash
git clone https://github.com/yonro/xmemo-copilot.git
copilot plugin install ./xmemo-copilot/plugins/xmemo
```

### 常用提示词示例

- *“打开 XMemo Workspace Canvas，记录我们决定保持插件零第三方依赖的 ADR，并梳理接下来的发布 TODO。”*
- *“在 Cost Ledger 里记录本月 AI 模型调用与设计工具订阅开销，并按币种汇总。”*
- *“审计当前代码库是否违背已激活的工程约束，并在 Handoff Studio 生成交接给 Claude Code 的检查点。”*

---

## 本地开发与质量门禁校验

要求 **Node.js >= 20.0.0**（无需 `npm install` 第三方包）：

```bash
npm run lint          # 对 plugins/、scripts/、test/ 执行语法检查
npm run plugin:check  # 运行 Agent Plugins 1.0 六项外部插件质量门禁
npm test              # 运行存储、回环 HTTP/SSE、双 SDK 解析、多币种账本等单元测试
npm run check         # 一键执行全部检查
```

在发布标签后，还可执行包含远程 Git 引用/SHA 一致性校验的实时 Gate 5 检查：

```bash
node scripts/check-agent-plugin.mjs --live-ref v1.0.0 --live-sha <40-char-commit-sha>
```

---

## `github/awesome-copilot` 外部插件提交元数据

```json
{
  "name": "xmemo",
  "source": {
    "source": "github",
    "repo": "yonro/xmemo-copilot",
    "path": "plugins/xmemo",
    "ref": "v1.0.0",
    "sha": "<40-char-commit-sha>"
  }
}
```

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
