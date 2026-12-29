#!/usr/bin/env bash

set -euo pipefail

if [[ -n "${INPUT_GITHUB_TOKEN:-}" ]]; then
  echo "::add-mask::${INPUT_GITHUB_TOKEN}"
  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
    echo "github_token=${INPUT_GITHUB_TOKEN}" >> "${GITHUB_OUTPUT}"
  fi
  echo "✓ Using explicitly provided github_token"
  exit 0
fi

ENABLE_MCP_LOWER="$(printf '%s' "${INPUT_ENABLE_GITHUB_MCP:-true}" | tr '[:upper:]' '[:lower:]')"
if [[ "${ENABLE_MCP_LOWER}" == "false" || "${ENABLE_MCP_LOWER}" == "0" || "${ENABLE_MCP_LOWER}" == "no" ]]; then
  if [[ -z "${ACTIONS_ID_TOKEN_REQUEST_URL:-}" || -z "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:-}" ]]; then
    echo "Skipping GitHub App OIDC token exchange (enable_github_mcp is false and id-token permission is not configured)."
    exit 0
  fi
fi

require_env() {
  local name="$1"
  if [[ -z "${!name:-}" ]]; then
    echo "::error::Environment variable '${name}' is required for GitHub App authentication." >&2
    exit 1
  fi
}

require_env QODER_PERSONAL_ACCESS_TOKEN
require_env GITHUB_SERVER_URL
require_env GITHUB_REPOSITORY

echo "::group::Configuring Qoder GitHub App authentication"
if [[ -z "${ACTIONS_ID_TOKEN_REQUEST_URL:-}" || -z "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:-}" ]]; then
  echo "::endgroup::"
  echo "::error::OIDC token request failed. Ensure your workflow job includes 'permissions: id-token: write' (or pass 'github_token' explicitly)." >&2
  exit 1
fi

if [[ "${ACTIONS_ID_TOKEN_REQUEST_URL}" == *"?"* ]]; then
  OIDC_REQUEST_URL="${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=qoder-action"
else
  OIDC_REQUEST_URL="${ACTIONS_ID_TOKEN_REQUEST_URL}?audience=qoder-action"
fi

echo "Requesting GitHub Actions OIDC token..."
RESPONSE="$(curl -sSf -H "Authorization: Bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}" "${OIDC_REQUEST_URL}")"
OIDC_TOKEN="$(printf '%s' "${RESPONSE}" | jq -r '.value // empty')"

if [[ -z "${OIDC_TOKEN}" ]]; then
  echo "::endgroup::"
  echo "::error::Failed to extract OIDC token from GitHub Actions response." >&2
  exit 1
fi

EXCHANGE_URL="${QODER_GITHUB_TOKEN_EXCHANGE_URL:-https://qoder.com/api/github/github-app-token-exchange}"
TOKEN_RESPONSE_FILE="$(mktemp)"
# shellcheck disable=SC2317
cleanup() {
  rm -f "${TOKEN_RESPONSE_FILE}"
}
trap cleanup EXIT

HTTP_CODE="$(curl -X POST -w "%{http_code}" -s -o "${TOKEN_RESPONSE_FILE}" \
  -H "Authorization: Bearer ${OIDC_TOKEN}" \
  -H "X-Qoder-Personal-Access-Token: ${QODER_PERSONAL_ACCESS_TOKEN}" \
  "${EXCHANGE_URL}")"

if [[ ! -s "${TOKEN_RESPONSE_FILE}" ]]; then
  echo "::endgroup::"
  echo "::error::Empty response from Qoder GitHub App token exchange endpoint (HTTP ${HTTP_CODE})." >&2
  exit 1
fi

TOKEN_RESPONSE="$(cat "${TOKEN_RESPONSE_FILE}")"

if ! printf '%s' "${TOKEN_RESPONSE}" | jq empty >/dev/null 2>&1; then
  echo "::endgroup::"
  echo "::error::Invalid JSON response from token exchange endpoint (HTTP ${HTTP_CODE}): ${TOKEN_RESPONSE}" >&2
  exit 1
fi

if [[ "${HTTP_CODE}" -ne 200 ]]; then
  echo "::endgroup::"
  ERROR_MESSAGE="$(printf '%s' "${TOKEN_RESPONSE}" | jq -r '.errorMessage // "Unknown"')"
  REQUEST_ID="$(printf '%s' "${TOKEN_RESPONSE}" | jq -r '.requestId // "N/A"')"

  if printf '%s' "${ERROR_MESSAGE}" | grep -qi "invalid personal access token"; then
    echo "::error::Your Qoder Personal Access Token is invalid or expired. Please update the secret and try again." >&2
  elif printf '%s' "${ERROR_MESSAGE}" | grep -qi "no authorized record\|GitHub App is not installed"; then
    echo "::error::The Qoder GitHub App (qoderai) is not installed on ${GITHUB_REPOSITORY}. Run '/setup-github' in Qoder CLI or install the app at https://qoder.com/account/integrations." >&2
  elif printf '%s' "${ERROR_MESSAGE}" | grep -qi "invalid OIDC token"; then
    echo "::error::OIDC authentication failed. Please re-run the workflow job." >&2
  else
    echo "::error::GitHub App token exchange failed (${ERROR_MESSAGE}). Request ID: ${REQUEST_ID}" >&2
  fi
  exit 1
fi

GITHUB_TOKEN="$(printf '%s' "${TOKEN_RESPONSE}" | jq -r '.token // empty')"
if [[ -z "${GITHUB_TOKEN}" ]]; then
  echo "::endgroup::"
  echo "::error::Failed to read installation token from exchange response." >&2
  exit 1
fi

echo "::add-mask::${GITHUB_TOKEN}"
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "github_token=${GITHUB_TOKEN}" >> "${GITHUB_OUTPUT}"
fi

if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  BOT_LOGIN="qoderai[bot]"
  BOT_ID="215938697"

  SERVER_HOST="${GITHUB_SERVER_URL#https://}"
  SERVER_HOST="${SERVER_HOST#http://}"
  SERVER_HOST="${SERVER_HOST%%/*}"

  if [[ "${SERVER_HOST}" == "github.com" ]]; then
    NOREPLY_DOMAIN="users.noreply.github.com"
  else
    NOREPLY_DOMAIN="users.noreply.${SERVER_HOST}"
  fi

  git config user.name "${BOT_LOGIN}"
  git config user.email "${BOT_ID}+${BOT_LOGIN}@${NOREPLY_DOMAIN}"
  git config --unset-all "http.${GITHUB_SERVER_URL}/.extraheader" 2>/dev/null || true

  if git remote get-url origin >/dev/null 2>&1; then
    git remote set-url origin "https://x-access-token:${GITHUB_TOKEN}@${SERVER_HOST}/${GITHUB_REPOSITORY}.git"
  fi
fi

echo "::endgroup::"
echo "✓ Authenticated as qoderai[bot]"
