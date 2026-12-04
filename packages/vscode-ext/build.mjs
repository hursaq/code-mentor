import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(root, 'dist');
const webSrcDist = path.resolve(root, '../web/dist');
const webDestDir = path.join(root, 'media', 'web');
const coreEntry = path.resolve(root, '../core/src/index.ts');

fs.mkdirSync(distDir, { recursive: true });
fs.mkdirSync(webDestDir, { recursive: true });

// 1. 打包 VS Code 插件主入口（CommonJS）
await esbuild.build({
  entryPoints: [path.join(root, 'src', 'extension.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: ['node20'],
  external: ['vscode'],
  outfile: path.join(distDir, 'extension.js'),
  sourcemap: true,
});

// 2. 打包自包含的本地核心引擎（供 .vsix 独立安装时开箱自动拉起）
await esbuild.build({
  entryPoints: [coreEntry],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: ['node24'],
  external: ['node:sqlite'],
  outfile: path.join(distDir, 'core-server.mjs'),
  sourcemap: false,
});

// 3. 复制已构建的 Web 看板静态资源到插件 media/web 目录
if (fs.existsSync(webSrcDist)) {
  for (const file of fs.readdirSync(webSrcDist)) {
    const src = path.join(webSrcDist, file);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, path.join(webDestDir, file));
    }
  }
}

console.log('[vscode-ext] 插件与内置核心引擎构建完成 -> packages/vscode-ext/dist');
