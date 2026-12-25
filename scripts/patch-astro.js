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
  if (content.includes('pomegranate-data-store-patch-v3')) {
    return;
  }

  const replacementFromModule = `  /* pomegranate-data-store-patch-v3 */
  static async fromModule() {
    const isDevStore =
      typeof process !== 'undefined' &&
      process.env?.NODE_ENV !== 'production' &&
      !process.argv?.includes?.('build');
    try {
      const data = await import("astro:data-layer-content");
      let map;
      if (data.default instanceof Map) {
        map = data.default;
      } else if (data.default) {
        map = devalue.unflatten(data.default);
      }
      if (isDevStore && (!map || !map.has('blog') || map.get('blog')?.size === 0)) {
        try {
          const fs = await import('node:fs');
          const path = await import('node:path');
          let newestPath = null;
          let newestMtime = -1;
          for (const cand of [
            path.resolve(process.cwd(), '.astro', 'data-store.json'),
            path.resolve(process.cwd(), 'node_modules', '.astro', 'data-store.json'),
          ]) {
            if (fs.existsSync(cand)) {
              const mt = fs.statSync(cand).mtimeMs;
              if (mt > newestMtime) {
                newestMtime = mt;
                newestPath = cand;
              }
            }
          }
          if (newestPath) {
            const raw = fs.readFileSync(newestPath, 'utf-8');
            const diskMap = devalue.unflatten(JSON.parse(raw));
            if (diskMap && diskMap.has('blog')) {
              return ImmutableDataStore.fromMap(diskMap);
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

  const replacementSingleton = `function dataStoreSingleton() {
  let instance = void 0;
  let cachedMtimeMs = null;
  let cachedStorePath = null;
  let fsMod = null;
  let pathMod = null;
  return {
    get: async () => {
      const isDevStore =
        typeof process !== 'undefined' &&
        process.env?.NODE_ENV !== 'production' &&
        !process.argv?.includes?.('build');
      if (isDevStore) {
        try {
          if (!fsMod) fsMod = await import('node:fs');
          if (!pathMod) pathMod = await import('node:path');
          let foundPath = null;
          let foundMtime = -1;
          for (const cand of [
            pathMod.resolve(process.cwd(), '.astro', 'data-store.json'),
            pathMod.resolve(process.cwd(), 'node_modules', '.astro', 'data-store.json'),
          ]) {
            if (fsMod.existsSync(cand)) {
              const mt = fsMod.statSync(cand).mtimeMs;
              if (mt > foundMtime) {
                foundMtime = mt;
                foundPath = cand;
              }
            }
          }
          if (foundPath) {
            if (!instance || foundPath !== cachedStorePath || foundMtime !== cachedMtimeMs) {
              const raw = fsMod.readFileSync(foundPath, 'utf-8');
              const diskMap = devalue.unflatten(JSON.parse(raw));
              if (diskMap instanceof Map) {
                instance = await ImmutableDataStore.fromMap(diskMap);
                cachedMtimeMs = foundMtime;
                cachedStorePath = foundPath;
                return instance;
              }
            }
            return instance;
          }
        } catch {
          if (instance) return instance;
        }
      }
      if (!instance) {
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
  const fromModuleBlockRegex =
    /(?:  \/\* pomegranate-data-store-patch(?:-v\d+)? \*\/\r?\n)?  static async fromModule\(\) \{[\s\S]*?    return new ImmutableDataStore\(\);\r?\n  \}/;
  if (fromModuleBlockRegex.test(content)) {
    content = content.replace(fromModuleBlockRegex, replacementFromModule);
    modified = true;
  }

  const singletonBlockRegex = /function dataStoreSingleton\(\) \{[\s\S]*?\r?\n\}/;
  if (singletonBlockRegex.test(content)) {
    content = content.replace(singletonBlockRegex, replacementSingleton);
    modified = true;
  }

  if (modified) {
    fs.writeFileSync(dataStorePath, content, 'utf-8');
    console.log(
      '[patch-astro] Successfully patched Astro data-store (v2) for Content Layer dev freshness.'
    );
  }
}

export function patchAstroRouteCacheHook() {
  const pluginPath = path.resolve(
    process.cwd(),
    'node_modules',
    'astro',
    'dist',
    'vite-plugin-astro-server',
    'plugin.js'
  );

  if (!fs.existsSync(pluginPath)) {
    return;
  }

  let content = fs.readFileSync(pluginPath, 'utf-8');
  if (content.includes('pomegranate-route-cache-hook')) {
    return;
  }

  const target = '      const controller = createController({ loader });';
  const replacement = `      const controller = createController({ loader });
      /* pomegranate-route-cache-hook */
      globalThis.__pomegranateClearRouteCache = () => {
        try {
          pipeline.clearRouteCache();
        } catch {}
      };`;

  if (content.includes(target)) {
    content = content.replace(target, replacement);
    fs.writeFileSync(pluginPath, content, 'utf-8');
    console.log(
      '[patch-astro] Successfully patched Astro dev server plugin with routeCache clear hook.'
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
patchAstroRouteCacheHook();
patchViteModuleRunnerTimeout();
patchViteServerTransport();
patchViteWatcherEbusy();
