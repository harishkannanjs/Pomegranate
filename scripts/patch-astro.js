import fs from 'node:fs';
import path from 'node:path';

export function patchAstroDataStore() {
  const mutableDataStorePath = path.resolve(
    process.cwd(),
    'node_modules',
    'astro',
    'dist',
    'content',
    'mutable-data-store.js'
  );

  if (!fs.existsSync(mutableDataStorePath)) {
    return;
  }

  let content = fs.readFileSync(mutableDataStorePath, 'utf-8');
  if (content.includes('safeAtomicRename')) {
    return;
  }

  const helper = `
async function safeAtomicRename(tempFile, filePath) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fs.rename(tempFile, filePath);
      return;
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
        if (attempt < 4) {
          await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
          continue;
        }
        await fs.copyFile(tempFile, filePath);
        await fs.unlink(tempFile).catch(() => {});
        return;
      }
      throw err;
    }
  }
}
`;

  content =
    helper +
    '\n' +
    content.replace(
      'await fs.rename(tempFile, filePath);',
      'await safeAtomicRename(tempFile, filePath);'
    );

  fs.writeFileSync(mutableDataStorePath, content, 'utf-8');
  console.log(
    '[patch-astro] Successfully patched Astro mutable-data-store for Windows EPERM resilience.'
  );
}

export function patchViteModuleRunnerTimeout() {
  const viteFiles = [
    path.resolve(process.cwd(), 'node_modules', 'vite', 'dist', 'node', 'module-runner.js'),
    path.resolve(process.cwd(), 'node_modules', 'vite', 'dist', 'client', 'client.mjs'),
  ];

  for (const filePath of viteFiles) {
    if (!fs.existsSync(filePath)) continue;
    let content = fs.readFileSync(filePath, 'utf-8');
    if (content.includes('transport.timeout ?? 6e4')) {
      content = content.replace(/transport\.timeout \?\? 6e4/g, 'transport.timeout ?? 300000');
      fs.writeFileSync(filePath, content, 'utf-8');
      console.log(
        `[patch-astro] Successfully patched Vite module-runner transport timeout in ${path.basename(filePath)}.`
      );
    }
  }
}

export function patchViteServerTransport() {
  const depChunkDir = path.resolve(process.cwd(), 'node_modules', 'vite', 'dist', 'node', 'chunks');
  if (!fs.existsSync(depChunkDir)) return;
  const chunkFiles = fs
    .readdirSync(depChunkDir)
    .filter((f) => f.startsWith('dep-') && f.endsWith('.js'));
  for (const file of chunkFiles) {
    const fullPath = path.join(depChunkDir, file);
    let content = fs.readFileSync(fullPath, 'utf-8');
    if (
      content.includes('const createServerModuleRunnerTransport = (options) => {') &&
      !content.includes('timeout: 300000')
    ) {
      content = content.replace(
        'return {\n    connect({ onMessage }) {',
        'return {\n    timeout: 300000,\n    connect({ onMessage }) {'
      );
      fs.writeFileSync(fullPath, content, 'utf-8');
      console.log(
        `[patch-astro] Successfully patched createServerModuleRunnerTransport in ${file}.`
      );
    }
  }
}

patchAstroDataStore();
patchViteModuleRunnerTimeout();
patchViteServerTransport();
