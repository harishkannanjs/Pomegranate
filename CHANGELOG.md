# Changelog

All notable changes to Pomegranate will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-23

### Added
- One-click GitHub Codespaces launch via `.devcontainer/` with pinned Node.js 24 and Bun 1.4.0.
- Shared Host/Origin guard protecting all dev-only `/api/*` endpoints across localhost and Codespaces.
- Guided "Push to GitHub" workflow with automatic fork connection, safe sync/align, and conflict abort.
- First-run Codespaces checklist, personal resume link, and unsaved-changes guard.
- In-dashboard upstream update notifier and safe merge updater.
