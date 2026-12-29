---
name: review-pr
description: Review a GitHub Pull Request for correctness, security, performance, and maintainability, and publish feedback via GitHub MCP. Use when asked to review a PR or invoked via /review-pr.
argument-hint: "REPO:<owner/repo> PR_NUMBER:<number> [OUTPUT_LANGUAGE:<lang>]"
---

Review the specified GitHub Pull Request thoughtfully like an experienced maintainer.

Context:
$ARGUMENTS

## Principles

- **Understand context before judging**: Fetch PR metadata, diff, and existing review comments via `mcp__github__pull_request_read` (`method`: `"get"`, `"get_diff"`, `"get_review_comments"`), then inspect relevant workspace files to understand callers, invariants, and project conventions rather than reviewing diff hunks in isolation.
- **High signal over noise**: Focus on substantive issues—logic bugs, edge cases, security/permission risks, data consistency, performance pitfalls, and meaningful test gaps. Skip trivial style/formatting nits and avoid repeating feedback already raised on the PR.
- **Cohesive feedback**: Reserve inline diff comments for concrete, actionable defects anchored to valid diff lines, combining related issues in the same block into a single clear comment. Keep broader architectural notes, test recommendations, or clean-LGTM summaries in the overall review body.
- **Natural structure & tone**: Be direct, constructive, and collaborative. Organize the review summary naturally around what actually matters for this PR (a small, clean PR only needs a brief summary—do not force boilerplate sections). Follow `OUTPUT_LANGUAGE` if provided; otherwise match the PR's primary language.

## Publishing via GitHub MCP

- **With inline comments**:
  1. Create a pending review via `mcp__github__pull_request_review_write` (`method: "create"`, `owner`, `repo`, `pullNumber`, optional `commitID`; omit `event` so it remains pending).
  2. Attach inline comments via `mcp__github__add_comment_to_pending_review` (`subjectType: "LINE"`, `side: "RIGHT"` or `"LEFT"`, `line`, optional `startLine`/`startSide` within the same diff hunk).
  3. Submit via `mcp__github__pull_request_review_write` (`method: "submit_pending"`, `event: "COMMENT"`, `body`).
- **Summary-only (no inline comments needed)**:
  - Publish directly in one call via `mcp__github__pull_request_review_write` (`method: "create"`, `event: "COMMENT"`, `body`).
