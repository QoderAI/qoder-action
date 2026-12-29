#!/usr/bin/env bash

set -euo pipefail

RAW_VERSION="${GITHUB_MCP_VERSION:-v2.4.2}"
VERSION_NUM="${RAW_VERSION#v}"
TAG="v${VERSION_NUM}"

OS_RAW="$(uname -s)"
case "${OS_RAW}" in
  Linux*)
    OS="Linux"
    EXT="tar.gz"
    BIN_NAME="github-mcp-server"
    ;;
  Darwin*)
    OS="Darwin"
    EXT="tar.gz"
    BIN_NAME="github-mcp-server"
    ;;
  MINGW*|MSYS*|CYGWIN*)
    OS="Windows"
    EXT="zip"
    BIN_NAME="github-mcp-server.exe"
    ;;
  *)
    echo "::error::Unsupported operating system for github-mcp-server: ${OS_RAW}" >&2
    exit 1
    ;;
esac

ARCH_RAW="$(uname -m)"
case "${ARCH_RAW}" in
  x86_64|amd64)
    ARCH="x86_64"
    ;;
  aarch64|arm64)
    ARCH="arm64"
    ;;
  i386|i686)
    ARCH="i386"
    ;;
  *)
    echo "::error::Unsupported CPU architecture for github-mcp-server: ${ARCH_RAW}" >&2
    exit 1
    ;;
esac

INSTALL_DIR="${RUNNER_TEMP:-/tmp}/qoder-action-mcp/${TAG}"
BIN_PATH="${INSTALL_DIR}/${BIN_NAME}"

if [[ -x "${BIN_PATH}" ]]; then
  echo "✓ Reusing cached github-mcp-server ${TAG} at ${BIN_PATH}"
else
  mkdir -p "${INSTALL_DIR}"
  TMP_DIR="$(mktemp -d)"
  # shellcheck disable=SC2317
  cleanup() {
    if [[ -n "${TMP_DIR:-}" ]]; then
      rm -rf "${TMP_DIR}"
    fi
  }
  trap cleanup EXIT

  ARCHIVE_NAME="github-mcp-server_${OS}_${ARCH}.${EXT}"
  CHECKSUMS_NAME="github-mcp-server_${VERSION_NUM}_checksums.txt"
  BASE_URL="https://github.com/github/github-mcp-server/releases/download/${TAG}"

  CURL_ARGS=(-fsSL --retry 3 --retry-delay 2)
  SERVER_URL="${GITHUB_SERVER_URL:-https://github.com}"
  if [[ -n "${GITHUB_TOKEN:-}" && "${SERVER_URL%/}" == "https://github.com" ]]; then
    CURL_ARGS+=(-H "Authorization: Bearer ${GITHUB_TOKEN}")
  fi

  echo "::group::Installing official github-mcp-server (${TAG})"
  echo "Downloading ${ARCHIVE_NAME} from ${BASE_URL}..."
  curl "${CURL_ARGS[@]}" "${BASE_URL}/${ARCHIVE_NAME}" -o "${TMP_DIR}/${ARCHIVE_NAME}"
  curl "${CURL_ARGS[@]}" "${BASE_URL}/${CHECKSUMS_NAME}" -o "${TMP_DIR}/${CHECKSUMS_NAME}"

  EXPECTED_SHA="$(awk -v file="${ARCHIVE_NAME}" '$2 == file || $2 == "*"file { print $1 }' "${TMP_DIR}/${CHECKSUMS_NAME}")"
  if [[ -z "${EXPECTED_SHA}" ]]; then
    echo "::endgroup::"
    echo "::error::Checksum entry for ${ARCHIVE_NAME} not found in ${CHECKSUMS_NAME}" >&2
    exit 1
  fi

  if command -v sha256sum >/dev/null 2>&1; then
    ACTUAL_SHA="$(sha256sum "${TMP_DIR}/${ARCHIVE_NAME}" | awk '{ print $1 }')"
  elif command -v shasum >/dev/null 2>&1; then
    ACTUAL_SHA="$(shasum -a 256 "${TMP_DIR}/${ARCHIVE_NAME}" | awk '{ print $1 }')"
  else
    echo "::endgroup::"
    echo "::error::Neither sha256sum nor shasum is available to verify github-mcp-server archive" >&2
    exit 1
  fi

  if [[ "${EXPECTED_SHA}" != "${ACTUAL_SHA}" ]]; then
    echo "::endgroup::"
    echo "::error::SHA-256 checksum mismatch for ${ARCHIVE_NAME} (expected ${EXPECTED_SHA}, got ${ACTUAL_SHA})" >&2
    exit 1
  fi
  echo "✓ Checksum verified (${ACTUAL_SHA})"

  if [[ "${EXT}" == "tar.gz" ]]; then
    tar -xzf "${TMP_DIR}/${ARCHIVE_NAME}" -C "${TMP_DIR}"
  else
    unzip -q -o "${TMP_DIR}/${ARCHIVE_NAME}" -d "${TMP_DIR}"
  fi

  if [[ ! -f "${TMP_DIR}/${BIN_NAME}" ]]; then
    echo "::endgroup::"
    echo "::error::Extracted archive did not contain expected binary ${BIN_NAME}" >&2
    exit 1
  fi

  mv "${TMP_DIR}/${BIN_NAME}" "${BIN_PATH}"
  chmod +x "${BIN_PATH}"
  echo "::endgroup::"
  echo "✓ Installed github-mcp-server ${TAG} to ${BIN_PATH}"
fi

if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "bin_path=${BIN_PATH}" >> "${GITHUB_OUTPUT}"
fi
