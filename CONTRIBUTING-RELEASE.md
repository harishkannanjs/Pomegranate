# Release Steps (Maintainers)

1. Bump `version` in `package.json` following semver (`X.Y.Z`).
2. Add a matching `## [X.Y.Z] - YYYY-MM-DD` section at the top of `CHANGELOG.md`.
3. Run `node scripts/release-check.mjs` and confirm it passes.
4. Commit the change, tag `vX.Y.Z`, and push the commit and tag to `origin`.
5. Create a GitHub Release for tag `vX.Y.Z` using the matching `CHANGELOG.md` section as release notes.

> After v1.0.0, `Blogs/standalone/welcome-to-pomegranate.md` is frozen — only edit it when a documented feature genuinely changes.
