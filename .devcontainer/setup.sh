#!/usr/bin/env bash
set -euo pipefail

# Pinned runtime version matching tested local Bun runtime
BUN_VERSION="1.4.0"

mkdir -p .pomegranate
LOG_FILE=".pomegranate/setup.log"

log() {
  local msg="[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] $*"
  echo "$msg" | tee -a "$LOG_FILE"
}

fail() {
  local msg="$*"
  log "ERROR: $msg"
  exit 1
}

trap 'fail "Setup failed at line $LINENO (exit code $?)"' ERR

log "Starting Pomegranate Codespaces setup (bun v${BUN_VERSION})"

# Configure non-rebase merges for safe sync flows
git config --global pull.rebase false || true

# Ensure zip (and unzip) are installed for /api/export-zip and official bun installer
if ! command -v zip >/dev/null 2>&1 || ! command -v unzip >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  log "Installing required system packages (zip, unzip, curl)..."
  sudo apt-get update -y >>"$LOG_FILE" 2>&1
  sudo apt-get install -y --no-install-recommends zip unzip curl >>"$LOG_FILE" 2>&1
fi

# Install Bun at pinned version via official installer (do NOT use `npm i -g bun`)
export BUN_INSTALL="${HOME}/.bun"
export PATH="${BUN_INSTALL}/bin:${PATH}"

if ! command -v bun >/dev/null 2>&1 || [ "$(bun --version 2>/dev/null || true)" != "$BUN_VERSION" ]; then
  log "Installing Bun v${BUN_VERSION} via official install script..."
  curl -fsSL https://bun.sh/install | bash -s "bun-v${BUN_VERSION}" >>"$LOG_FILE" 2>&1
fi

if ! command -v bun >/dev/null 2>&1; then
  fail "bun binary not found on PATH after installation"
fi

INSTALLED_BUN="$(bun --version)"
log "Verified bun --version => ${INSTALLED_BUN}"

if [ "$INSTALLED_BUN" != "$BUN_VERSION" ]; then
  fail "Expected bun v${BUN_VERSION} but found v${INSTALLED_BUN}"
fi

# Install project dependencies strictly from lockfile
log "Running bun install --frozen-lockfile..."
bun install --frozen-lockfile >>"$LOG_FILE" 2>&1

log "Pomegranate Codespaces setup completed successfully."
