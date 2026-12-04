import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');

fs.mkdirSync(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(srcDir, 'main.ts')],
  bundle: true,
  format: 'iife',
  target: ['es2022'],
  outfile: path.join(distDir, 'app.js'),
  sourcemap: true,
});

fs.copyFileSync(path.join(srcDir, 'index.html'), path.join(distDir, 'index.html'));
fs.copyFileSync(path.join(srcDir, 'styles.css'), path.join(distDir, 'styles.css'));
console.log('[web] 构建完成 -> packages/web/dist');
