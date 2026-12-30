# Qoder Action

Turn your GitHub repository into an intelligent workspace with **Qoder**. Powered by `@qoder-ai/qoder-agent-sdk` (1.x) and the official **GitHub MCP Server**, Qoder Action enables automated pull request reviews, interactive `@qoder` assistance, and custom autonomous CI/CD tasks under the `qoderai[bot]` identity.

## Features

- **🤖 Intelligent Code Reviews**: Automatically analyze Pull Requests for logic bugs, security vulnerabilities, and test gaps with full repository context.
- **💬 Interactive `@qoder` Assistant**: Collaborate directly in Issues and PR review comments to explain code, diagnose bugs, or open Draft PRs with fixes.
- **🧩 Built-in Agent Skills**: Ships concise `review-pr` and `assistant` Skills—invocable either explicitly via `/review-pr` and `/assistant` or autonomously via natural language prompts.
- **🪪 Native `qoderai[bot]` Identity & GitHub MCP**: Exchanges GitHub OIDC for the `qoderai` GitHub App token (or accepts a custom `github_token` override) and runs GitHub's official [`github-mcp-server`](https://github.com/github/github-mcp-server) with SHA-256 verification.
- **🔑 Direct SDK PAT Auth**: Authenticates `@qoder-ai/qoder-agent-sdk` directly with your Qoder Personal Access Token.
- **🛡️ Hardened Untrusted-PR Isolation**: Enforces `strictMcpConfig: true`, isolates `settingSources` to `['user']` by default (preventing malicious `.mcp.json`, `.qoder/settings.json` hooks, or skill overrides in untrusted PRs), strips sensitive CI environment tokens, and keeps `.git/config` credential-free.
- **🧠 Context-Aware & Extensible**: Supports opt-in loading of project guidelines (`AGENTS.md`) and `.qoder/` skills/commands/agents via `allow_project_config: 'true'` for trusted workflows.

## Quick Start

### Option A: Automated Setup via Qoder CLI (Recommended)

Run `/setup-github` inside `qodercli` in your local repository and follow the interactive prompt to install the GitHub App, configure secrets, and open a setup PR automatically.

### Option B: Manual Setup

#### 1. Install the Qoder GitHub App & Create a PAT

1. Sign in to [https://qoder.com/account/integrations](https://qoder.com/account/integrations).
2. Connect your GitHub account and install the **qoderai** GitHub App on your target repository.
3. Generate a new **Personal Access Token** for CI.

#### 2. Add the Secret to GitHub

Store your token as a repository or organization secret named `QODER_PERSONAL_ACCESS_TOKEN`:

- Go to your repository's **Settings > Secrets and variables > Actions**.
- Click **New repository secret**.
- Name: `QODER_PERSONAL_ACCESS_TOKEN`
- Value: *Your generated Qoder PAT*

#### 3. Add a Workflow

Copy one of the ready-to-use workflows from [`examples/`](./examples/) into your repository's `.github/workflows/` directory:

| Workflow | Description | Source |
| :--- | :--- | :--- |
| **Code Review** | Automatically reviews Pull Requests for defects, security risks, and test gaps. | [`code-review.yml`](./examples/code-review.yml) |
| **Assistant** | Responds to `@qoder` mentions in Issue and PR comments to answer questions or create Draft PR fixes. | [`assistant.yml`](./examples/assistant.yml) |

> **Optional Custom Token Override**: If you prefer not to install the `qoderai` GitHub App, pass `github_token: ${{ github.token }}` (or a custom GitHub App/PAT token) in your workflow step; comments will then be posted under `github-actions[bot]` (or your custom token's identity) without requiring `id-token: write`.

## Configuration Reference

### Inputs

| Name | Description | Required | Default |
|------|-------------|----------|---------|
| `prompt` | Instructions or slash command for Qoder Agent (e.g., `/review-pr`, `/assistant`, or custom prompt). | **Yes** | - |
| `qoder_personal_access_token` | Your Qoder Personal Access Token. | **Yes** | - |
| `github_token` | Optional GitHub token override for GitHub MCP & Git. Defaults to exchanging OIDC (`id-token: write`) for the `qoderai[bot]` App token. | No | `''` |
| `model` | Model name or tier (e.g., `auto`, `performance`, `ultimate`, `efficient`, `lite`). | No | `''` |
| `max_turns` | Maximum number of agent turns. | No | `''` |
| `permission_mode` | SDK permission mode (`default`, `acceptEdits`, `auto`, `bypassPermissions`, `plan`, `dontAsk`). | No | `'default'` |
| `allowed_tools` | Additional comma- or newline-separated tools to pre-approve (e.g., `Edit,Write,Bash(npm test:*)`). | No | `''` |
| `disallowed_tools` | Comma- or newline-separated tools to explicitly block. | No | `''` |
| `system_prompt` | Extra instructions appended to the default Qoder system prompt. | No | `''` |
| `enable_github_mcp` | Enable the official `github-mcp-server` (`mcp__github__*`). | No | `'true'` |
| `github_mcp_version` | Release tag of `github/github-mcp-server` to install. | No | `'v2.4.2'` |
| `github_mcp_toolsets` | Comma-separated `GITHUB_TOOLSETS` exposed by `github-mcp-server`. | No | `'context,repos,issues,pull_requests'` |
| `github_mcp_read_only` | Run `github-mcp-server` in `--read-only` mode. | No | `'false'` |
| `mcp_config` | Additional MCP server definitions (inline JSON object or path to a JSON file). | No | `''` |
| `allow_project_config` | Load project-level `.qoder/` settings, `AGENTS.md`, and skills/commands/agents from the workspace. Keep `'false'` for untrusted PR triggers. | No | `'false'` |
| `persist_git_credentials` | Persist the GitHub token in `.git/config` `origin` URL for custom `git push` commands. | No | `'false'` |

### Outputs

| Name | Description |
|------|-------------|
| `result` | Final text response produced by Qoder Agent. |
| `session_id` | Session ID of the Qoder Agent run. |
| `output_file` | Path to the NDJSON file containing all streamed `SDKMessage` events. |
| `error` | Error message if execution failed. |

### Default Tool Permissions

In headless CI (`permission_mode: 'default'`), Qoder Action pre-approves safe workspace inspection tools (`Read`, `Grep`, `Glob`, `TodoWrite`), subagent/skill delegation (`Agent`, `Skill`), read-only Git inspection commands (`Bash(git diff:*)`, `Bash(git log:*)`, `Bash(git show:*)`, `Bash(git status:*)`), and native GitHub MCP tools (`mcp__github__*`), automatically denying unapproved interactive tool prompts.

To allow local file edits or custom shell commands in your workflow, pass `allowed_tools` (for example `Edit, Write, Bash(npm test:*)`) or configure `permission_mode: acceptEdits` / `bypassPermissions`.

## Customization

### Context Injection (`AGENTS.md`) & Custom `.qoder/` Extensions
For security against untrusted Pull Requests, Qoder Action runs with `strictMcpConfig: true` (ignoring workspace `.mcp.json` files) and `settingSources: ['user']` by default.

In trusted workflows (such as `@qoder` assistant workflows restricted to `OWNER` / `MEMBER` / `COLLABORATOR` or internal repositories), set `allow_project_config: 'true'` to load project-level `AGENTS.md` guidelines and custom `.qoder/skills/<name>/SKILL.md` (`.qoder/agents/*.md`, `.qoder/commands/*.md`) from the repository. Even when `allow_project_config: 'true'` is enabled, `strictMcpConfig: true` remains enforced so workspace `.mcp.json` files are never auto-executed; pass trusted MCP servers explicitly via `mcp_config`.

## Recipes & Best Practices

See the [Recipes Guide](./docs/recipes.md) for path filtering, credit-saving PR size limits, language customization, and local test execution workflows.

## License

This project is licensed under the [MIT License](./LICENSE).
