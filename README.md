# Qoder Action

Turn your GitHub repository into an intelligent workspace with **Qoder**. Powered by `@qoder-ai/qoder-agent-sdk` (1.x) and the official **GitHub MCP Server**, Qoder Action enables automated pull request reviews, interactive `@qoder` assistance, and custom autonomous CI/CD tasks—with direct PAT authentication and zero external GitHub App setup.

## Features

- **🤖 Intelligent Code Reviews**: Automatically analyze Pull Requests for logic bugs, security vulnerabilities, and test gaps with full repository context.
- **💬 Interactive `@qoder` Assistant**: Collaborate directly in Issues and PR review comments to explain code, diagnose bugs, or open Draft PRs with fixes.
- **🧩 Built-in Agent Skills**: Ships concise `review-pr` and `assistant` Skills—invocable either explicitly via `/review-pr` and `/assistant` or autonomously via natural language prompts.
- **🔌 Native GitHub MCP Integration**: Built-in setup and SHA-256 verification of GitHub's official [`github-mcp-server`](https://github.com/github/github-mcp-server) using your workflow's `GITHUB_TOKEN` (or a custom token).
- **🔑 Direct PAT Login**: Authenticates directly via `@qoder-ai/qoder-agent-sdk` using your Qoder Personal Access Token—no GitHub App installation or OIDC token exchange required.
- **🧠 Context-Aware & Extensible**: Automatically loads project guidelines from `AGENTS.md` and custom skills, commands, or subagents from `.qoder/`.

## Quick Start

### 1. Create a Qoder Personal Access Token

1. Sign in to [https://qoder.com/account/integrations](https://qoder.com/account/integrations).
2. Generate a new **Personal Access Token** for CI.

### 2. Add the Secret to GitHub

Store your token as a repository or organization secret named `QODER_PERSONAL_ACCESS_TOKEN`:

- Go to your repository's **Settings > Secrets and variables > Actions**.
- Click **New repository secret**.
- Name: `QODER_PERSONAL_ACCESS_TOKEN`
- Value: *Your generated Qoder PAT*

### 3. Add a Workflow

Copy one of the ready-to-use workflows from [`examples/`](./examples/) into your repository's `.github/workflows/` directory:

| Workflow | Description | Source |
| :--- | :--- | :--- |
| **Code Review** | Automatically reviews Pull Requests for defects, security risks, and test gaps. | [`code-review.yml`](./examples/code-review.yml) |
| **Assistant** | Responds to `@qoder` mentions in Issue and PR comments to answer questions or create Draft PR fixes. | [`assistant.yml`](./examples/assistant.yml) |

> **Tip for Assistant Workflow**: When using the default `GITHUB_TOKEN`, enable **Settings > Actions > General > Allow GitHub Actions to create and approve pull requests** in your repository if you want `@qoder` to open Draft PRs automatically (otherwise it pushes the fix branch and replies with a one-click PR compare link).

## Configuration Reference

### Inputs

| Name | Description | Required | Default |
|------|-------------|----------|---------|
| `prompt` | Instructions or slash command for Qoder Agent (e.g., `/review-pr`, `/assistant`, or custom prompt). | **Yes** | - |
| `qoder_personal_access_token` | Your Qoder Personal Access Token. | **Yes** | - |
| `github_token` | GitHub token passed to the official GitHub MCP Server. | No | `${{ github.token }}` |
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

### Context Injection (`AGENTS.md`)
Add an `AGENTS.md` file to your repository root to provide project-specific coding conventions, architecture notes, and review guidelines. Qoder automatically loads project-level instructions during execution.

### Custom Skills & Extensions (`.qoder/`)
Define custom `.qoder/skills/<name>/SKILL.md` (or `.qoder/agents/*.md`, `.qoder/commands/*.md`) in your repository to add project-specific workflows—or override the built-in `review-pr` and `assistant` skills with your own team standards.

## Recipes & Best Practices

See the [Recipes Guide](./docs/recipes.md) for path filtering, credit-saving PR size limits, language customization, and local test execution workflows.

## License

This project is licensed under the [MIT License](./LICENSE).
