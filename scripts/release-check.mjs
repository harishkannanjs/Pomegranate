import fs from 'node:fs';
import path from 'node:path';

/**
 * Verifies that package.json's version has a matching `## [X.Y.Z]` heading in CHANGELOG.md.
 * Usage: node scripts/release-check.mjs [optional-repo-root]
 */
const rootDir = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();
const pkgPath = path.join(rootDir, 'package.json');
const changelogPath = path.join(rootDir, 'CHANGELOG.md');

if (!fs.existsSync(pkgPath)) {
  console.error(`release-check: missing ${pkgPath}`);
  process.exit(1);
}
if (!fs.existsSync(changelogPath)) {
  console.error(`release-check: missing ${changelogPath}`);
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
const version = typeof pkg.version === 'string' ? pkg.version.trim() : '';

if (!version) {
  console.error('release-check: package.json is missing a valid version field');
  process.exit(1);
}

const changelog = fs.readFileSync(changelogPath, 'utf-8');
const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const headingRegex = new RegExp(`^##\\s+\\[${escaped}\\](?:\\s|$)`, 'm');

if (!headingRegex.test(changelog)) {
  console.error(
    `release-check: CHANGELOG.md has no matching heading "## [${version}]" for package.json version ${version}`
  );
  process.exit(1);
}

console.log(`release-check: OK (package.json v${version} matches CHANGELOG.md)`);
