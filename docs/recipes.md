# Recipes & Best Practices

This guide provides ready-to-use recipes for common automation scenarios with **Qoder Action v1**, combining GitHub Actions triggers with `@qoder-ai/qoder-agent-sdk` and native GitHub MCP capabilities.

- [Review by File Paths](#review-by-file-paths)
- [Review by Author](#review-by-author)
- [Review by Change Size (Credit Saver)](#review-by-change-size-credit-saver)
- [Custom Output Language](#custom-output-language)
- [Allowing Local File Edits & Test Execution](#allowing-local-file-edits--test-execution)

---

## Review by File Paths

**Scenario:** Focus AI review credits on critical modules (e.g., authentication logic, API routes) and skip low-risk documentation edits.

```yaml
name: Critical Path Review
on:
  pull_request:
    paths:
      - 'src/auth/**'
      - 'api/**'
      - 'config/security.yml'
    paths-ignore:
      - '**/*.md'
      - 'docs/**'

jobs:
  review:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
      id-token: write
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: QoderAI/qoder-action@v1
        with:
          qoder_personal_access_token: ${{ secrets.QODER_PERSONAL_ACCESS_TOKEN }}
          model: performance
          prompt: |
            /review-pr
            REPO:${{ github.repository }} PR_NUMBER:${{ github.event.pull_request.number }}
            FOCUS: Security vulnerabilities and critical logic errors.
```

---

## Review by Author

**Scenario:** Apply automated PR reviews only for external or non-owner contributors.

```yaml
name: New Contributor Review
on:
  pull_request:
    types: [opened, synchronize]

jobs:
  review:
    if: github.event.pull_request.author_association != 'OWNER' && github.event.pull_request.author_association != 'MEMBER'
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
      id-token: write
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: QoderAI/qoder-action@v1
        with:
          qoder_personal_access_token: ${{ secrets.QODER_PERSONAL_ACCESS_TOKEN }}
          prompt: |
            /review-pr
            REPO:${{ github.repository }} PR_NUMBER:${{ github.event.pull_request.number }}
```

---

## Review by Change Size (Credit Saver)

**Scenario:** Skip automated reviews for oversized PRs such as lockfile updates or bulk refactors.

```yaml
name: Budget-Friendly Review
on:
  pull_request:
    types: [opened, synchronize]

jobs:
  review:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
      id-token: write
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }

      - name: Check PR Size
        id: check_size
        run: |
          LINES_CHANGED=$(jq '(.pull_request.additions + .pull_request.deletions)' < "$GITHUB_EVENT_PATH")
          echo "Lines changed: $LINES_CHANGED"
          if [ "$LINES_CHANGED" -gt 500 ]; then
            echo "skip=true" >> "$GITHUB_OUTPUT"
          else
            echo "skip=false" >> "$GITHUB_OUTPUT"
          fi

      - uses: QoderAI/qoder-action@v1
        if: steps.check_size.outputs.skip == 'false'
        with:
          qoder_personal_access_token: ${{ secrets.QODER_PERSONAL_ACCESS_TOKEN }}
          prompt: |
            /review-pr
            REPO:${{ github.repository }} PR_NUMBER:${{ github.event.pull_request.number }}
```

---

## Custom Output Language

**Scenario:** Ensure reviews and assistant replies use your team's primary language (e.g., Chinese).

```yaml
      - uses: QoderAI/qoder-action@v1
        with:
          qoder_personal_access_token: ${{ secrets.QODER_PERSONAL_ACCESS_TOKEN }}
          prompt: |
            /review-pr
            REPO:${{ github.repository }} PR_NUMBER:${{ github.event.pull_request.number }}
            OUTPUT_LANGUAGE: Chinese
```

---

## Allowing Local File Edits & Test Execution

**Scenario:** By default, Qoder Action pre-approves read-only inspection tools, subagent delegation, and native GitHub MCP tools (`mcp__github__*`). When building a custom CI workflow where the agent should edit files locally and run unit tests, grant explicit tool permissions via `allowed_tools`:

```yaml
name: Auto Fix & Test
on:
  workflow_dispatch:
    inputs:
      task:
        description: 'Maintenance task for Qoder'
        required: true

jobs:
  maintenance:
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
      id-token: write
    steps:
      - uses: actions/checkout@v4
      - id: qoder
        uses: QoderAI/qoder-action@v1
        with:
          qoder_personal_access_token: ${{ secrets.QODER_PERSONAL_ACCESS_TOKEN }}
          allowed_tools: |
            Edit
            Write
            Bash(npm test:*)
          prompt: ${{ inputs.task }}
      - name: Print Summary
        run: echo "${{ steps.qoder.outputs.result }}"
```
