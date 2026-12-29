#!/usr/bin/env bash

set -euo pipefail

# Best-effort instant reaction (👀) on the triggering comment so users get
# immediate visual feedback while the Agent SDK runtime initializes.
if [[ -z "${GITHUB_TOKEN:-}" || -z "${GITHUB_EVENT_PATH:-}" || ! -f "${GITHUB_EVENT_PATH}" ]]; then
  exit 0
fi

if ! command -v jq >/dev/null 2>&1; then
  exit 0
fi

COMMENT_ID="$(jq -r '.comment.id // empty' "${GITHUB_EVENT_PATH}" 2>/dev/null || true)"
if [[ -z "${COMMENT_ID}" || ! "${COMMENT_ID}" =~ ^[0-9]+$ ]]; then
  exit 0
fi

API_BASE="${GITHUB_API_URL:-https://api.github.com}"
REPO="${GITHUB_REPOSITORY:-}"
if [[ -z "${REPO}" ]]; then
  exit 0
fi

case "${GITHUB_EVENT_NAME:-}" in
  issue_comment)
    REACTION_URL="${API_BASE}/repos/${REPO}/issues/comments/${COMMENT_ID}/reactions"
    ;;
  pull_request_review_comment)
    REACTION_URL="${API_BASE}/repos/${REPO}/pulls/comments/${COMMENT_ID}/reactions"
    ;;
  *)
    exit 0
    ;;
esac

if curl -fsSL -X POST "${REACTION_URL}" \
  -H "Accept: application/vnd.github+json" \
  -H "Authorization: Bearer ${GITHUB_TOKEN}" \
  -H "X-GitHub-Api-Version: 2022-11-28" \
  -d '{"content":"eyes"}' >/dev/null 2>&1; then
  echo "✓ Added 👀 reaction to comment ${COMMENT_ID}"
fi
