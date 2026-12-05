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

export function patchAstroImmutableDataStore() {
  const dataStorePath = path.resolve(
    process.cwd(),
    'node_modules',
    'astro',
    'dist',
    'content',
    'data-store.js'
  );

  if (!fs.existsSync(dataStorePath)) {
    return;
  }

  let content = fs.readFileSync(dataStorePath, 'utf-8');
  if (content.includes('pomegranate-data-store-patch')) {
    return;
  }

  const targetFromModule = `  static async fromModule() {
    try {
      const data = await import("astro:data-layer-content");
      if (data.default instanceof Map) {
        return ImmutableDataStore.fromMap(data.default);
      }
      const map = devalue.unflatten(data.default);
      return ImmutableDataStore.fromMap(map);
    } catch {
    }
    return new ImmutableDataStore();
  }`;

  const replacementFromModule = `  /* pomegranate-data-store-patch */
  static async fromModule() {
    try {
      const data = await import("astro:data-layer-content");
      let map;
      if (data.default instanceof Map) {
        map = data.default;
      } else if (data.default) {
        map = devalue.unflatten(data.default);
      }
      if (!map || !map.has('blog') || map.get('blog')?.size === 0) {
        try {
          const fs = await import('node:fs');
          const path = await import('node:path');
          for (const cand of [
            path.resolve(process.cwd(), '.astro', 'data-store.json'),
            path.resolve(process.cwd(), 'node_modules', '.astro', 'data-store.json'),
          ]) {
            if (fs.existsSync(cand)) {
              const raw = fs.readFileSync(cand, 'utf-8');
              const diskMap = devalue.unflatten(JSON.parse(raw));
              if (diskMap && diskMap.has('blog') && diskMap.get('blog')?.size > 0) {
                return ImmutableDataStore.fromMap(diskMap);
              }
            }
          }
        } catch {}
      }
      if (map) {
        return ImmutableDataStore.fromMap(map);
      }
    } catch {
    }
    return new ImmutableDataStore();
  }`;

  const targetSingleton = `function dataStoreSingleton() {
  let instance = void 0;
  return {
    get: async () => {
      if (!instance) {
        instance = ImmutableDataStore.fromModule();
      }
      return instance;
    },
    set: (store) => {
      instance = store;
    }
  };
}`;

  const replacementSingleton = `function dataStoreSingleton() {
  let instance = void 0;
  return {
    get: async () => {
      if (!instance || !instance.hasCollection('blog') || instance.values('blog').length === 0) {
        instance = await ImmutableDataStore.fromModule();
      }
      return instance;
    },
    set: (store) => {
      instance = store;
    }
  };
}`;

  let modified = false;
  if (content.includes(targetFromModule)) {
    content = content.replace(targetFromModule, replacementFromModule);
    modified = true;
  }
  if (content.includes(targetSingleton)) {
    content = content.replace(targetSingleton, replacementSingleton);
    modified = true;
  }

  if (modified) {
    fs.writeFileSync(dataStorePath, content, 'utf-8');
    console.log(
      '[patch-astro] Successfully patched Astro data-store for Content Layer dev resilience.'
    );
  }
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

export function patchViteWatcherEbusy() {
  const depChunkDir = path.resolve(process.cwd(), 'node_modules', 'vite', 'dist', 'node', 'chunks');
  if (!fs.existsSync(depChunkDir)) return;
  const chunkFiles = fs
    .readdirSync(depChunkDir)
    .filter((f) => f.startsWith('dep-') && f.endsWith('.js'));
  for (const file of chunkFiles) {
    const fullPath = path.join(depChunkDir, file);
    let content = fs.readFileSync(fullPath, 'utf-8');
    let modified = false;

    // 1. Guard createFsWatchInstance against synchronous EBUSY/EPERM errors on Windows
    if (
      content.includes(
        'function createFsWatchInstance(path, options, listener, errHandler, emitRaw)'
      ) &&
      !content.includes("error.code === 'EBUSY'")
    ) {
      content = content.replace(
        '  } catch (error) {\n    errHandler(error);\n  }',
        "  } catch (error) {\n    if (error && (error.code === 'EBUSY' || error.code === 'EPERM')) return;\n    errHandler(error);\n  }"
      );
      modified = true;
    }

    // 2. Guard Chokidar _handleError against emitting unhandled EV_ERROR for EBUSY on Windows
    if (
      content.includes("code !== 'ENOENT' && code !== 'ENOTDIR'") &&
      !content.includes("code !== 'EBUSY'")
    ) {
      content = content.replace(
        "code !== 'ENOENT' && code !== 'ENOTDIR'",
        "code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'EBUSY'"
      );
      modified = true;
    }

    if (modified) {
      fs.writeFileSync(fullPath, content, 'utf-8');
      console.log(
        `[patch-astro] Successfully patched Chokidar watcher for Windows EBUSY resilience in ${file}.`
      );
    }
  }
}

patchAstroDataStore();
patchAstroImmutableDataStore();
patchViteModuleRunnerTimeout();
patchViteServerTransport();
patchViteWatcherEbusy();
