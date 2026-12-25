#!/usr/bin/env bash
set -euo pipefail

mkdir -p .pomegranate
LOG_FILE=".pomegranate/dev-server.log"
PORT=4321

export BUN_INSTALL="${HOME}/.bun"
export PATH="${BUN_INSTALL}/bin:${PATH}"

is_port_listening() {
  if command -v ss >/dev/null 2>&1; then
    ss -tln 2>/dev/null | grep -qE ":${PORT}([[:space:]]|$)"
    return $?
  fi
  if command -v lsof >/dev/null 2>&1; then
    lsof -iTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1
    return $?
  fi
  if command -v nc >/dev/null 2>&1; then
    nc -z 127.0.0.1 "${PORT}" >/dev/null 2>&1
    return $?
  fi
  (echo >/dev/tcp/127.0.0.1/"${PORT}") >/dev/null 2>&1
}

if is_port_listening; then
  echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Dev server already listening on port ${PORT}; skipping duplicate start." >>"$LOG_FILE"
  exit 0
fi

if ! command -v bun >/dev/null 2>&1; then
  echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] ERROR: bun not found on PATH. Run .devcontainer/setup.sh first." >>"$LOG_FILE"
  exit 1
fi

echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Starting Pomegranate dev server on port ${PORT}..." >>"$LOG_FILE"
nohup bun run dev >>"$LOG_FILE" 2>&1 </dev/null &
disown || true
