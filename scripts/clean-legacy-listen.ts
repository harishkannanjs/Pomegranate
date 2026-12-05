/**
 * clean-legacy-listen.ts
 * Opt-in utility script to audit and clean legacy Piper frontmatter fields
 * and pre-generated audio files.
 * Defaults to --dry-run unless --execute is explicitly passed.
 */

import fs from 'node:fs';
import path from 'node:path';

const isExecute = process.argv.includes('--execute') || process.argv.includes('--clean');
const isDryRun = !isExecute;

console.log(
  `[listen:clean-legacy] Running in ${isDryRun ? 'DRY-RUN mode (safe, no changes)' : 'EXECUTE mode (applying changes)'}...`
);

const blogDirs = [
  path.resolve(process.cwd(), 'Blogs', 'standalone'),
  path.resolve(process.cwd(), 'Blogs', 'series'),
];

let legacyFrontmatterFound = 0;
let legacyFilesRemoved = 0;

function walkDir(dir: string, callback: (file: string) => void) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(fullPath, callback);
    } else if (/\.(md|mdx)$/.test(entry.name)) {
      callback(fullPath);
    }
  }
}

// 1. Audit Markdown frontmatter
for (const dir of blogDirs) {
  walkDir(dir, (filePath) => {
    const content = fs.readFileSync(filePath, 'utf-8');
    const frontmatterMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!frontmatterMatch) return;

    const rawYaml = frontmatterMatch[1];
    const hasLegacy = /^(audio|subtitle|duration|hash):/m.test(rawYaml);

    if (hasLegacy) {
      legacyFrontmatterFound++;
      console.log(`  Found legacy frontmatter in: ${path.relative(process.cwd(), filePath)}`);

      if (!isDryRun) {
        const cleanedYaml = rawYaml
          .split(/\r?\n/)
          .filter((line) => !/^(audio|subtitle|duration|hash):/.test(line.trim()))
          .join('\n');
        const updatedContent = content.replace(
          /^---\r?\n[\s\S]*?\r?\n---/,
          `---\n${cleanedYaml}\n---`
        );
        fs.writeFileSync(filePath, updatedContent, 'utf-8');
      }
    }
  });
}

// 2. Audit public/audio legacy directory
const publicAudioDir = path.resolve(process.cwd(), 'public', 'audio');
if (fs.existsSync(publicAudioDir)) {
  const files = fs.readdirSync(publicAudioDir, { recursive: true }) as string[];
  for (const f of files) {
    const full = path.join(publicAudioDir, f);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      legacyFilesRemoved++;
      console.log(`  Found legacy audio artifact: public/audio/${f}`);
      if (!isDryRun) {
        fs.unlinkSync(full);
      }
    }
  }
  if (!isDryRun) {
    try {
      fs.rmSync(publicAudioDir, { recursive: true, force: true });
      console.log('  Cleaned public/audio/ directory.');
    } catch {}
  }
}

console.log('\n[listen:clean-legacy] Summary:');
console.log(`  Legacy frontmatter instances: ${legacyFrontmatterFound}`);
console.log(`  Legacy audio artifacts: ${legacyFilesRemoved}`);
if (isDryRun) {
  console.log('\nTo apply changes, run: bun run listen:clean-legacy --execute');
} else {
  console.log('\nAll legacy Listen artifacts successfully cleaned.');
}
