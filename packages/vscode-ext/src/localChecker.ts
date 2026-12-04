import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { SupportedLanguage } from '@code-mentor/shared';

const execFileAsync = promisify(execFile);

export interface LocalSyntaxCheckResult {
  ok: boolean;
  available: boolean;
  errorMessage: string;
  line: number | null;
  column: number | null;
}

async function execCapture(
  cmd: string,
  args: string[],
  cwd: string,
): Promise<{ ok: boolean; notFound: boolean; output: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd,
      timeout: 12_000,
      encoding: 'utf8',
      windowsHide: true,
    });
    return { ok: true, notFound: false, output: (stderr || stdout || '').trim() };
  } catch (err) {
    const e = err as { code?: string | number; stdout?: string; stderr?: string; message?: string };
    if (e.code === 'ENOENT') {
      return { ok: false, notFound: true, output: '' };
    }
    return {
      ok: false,
      notFound: false,
      output: (e.stderr || e.stdout || e.message || '').trim(),
    };
  }
}

function parseLineCol(language: SupportedLanguage, output: string): { line: number | null; column: number | null } {
  if (language === 'c') {
    const m = output.match(/:(\d+):(\d+):\s*(?:fatal\s+)?error:/i) || output.match(/:(\d+):(\d+):/);
    if (m) return { line: Number(m[1]), column: Number(m[2]) };
  } else if (language === 'python') {
    const m = output.match(/line\s+(\d+)/i);
    if (m) return { line: Number(m[1]), column: null };
  } else if (language === 'java') {
    const m = output.match(/\.java:(\d+):\s*error:/i);
    if (m) return { line: Number(m[1]), column: null };
  }
  return { line: null, column: null };
}

/**
 * 不依赖第三方 VS Code 语言扩展，直接调用本机 gcc / g++ / python / javac 对保存的文件进行静默语法与编译检错
 */
export async function runLocalCompilerCheck(
  filePath: string,
  language: SupportedLanguage,
): Promise<LocalSyntaxCheckResult> {
  if (!filePath || !fs.existsSync(filePath)) {
    return { ok: true, available: false, errorMessage: '', line: null, column: null };
  }

  const ext = path.extname(filePath).toLowerCase();
  const cwd = path.dirname(filePath);

  if (language === 'c') {
    const compiler =
      ext === '.c'
        ? process.env.CODE_MENTOR_GCC || 'gcc'
        : process.env.CODE_MENTOR_GXX || 'g++';
    const res = await execCapture(compiler, ['-fsyntax-only', filePath], cwd);
    if (res.notFound) {
      return { ok: true, available: false, errorMessage: '', line: null, column: null };
    }
    const loc = parseLineCol('c', res.output);
    return {
      ok: res.ok,
      available: true,
      errorMessage: res.ok ? '' : res.output,
      line: loc.line,
      column: loc.column,
    };
  }

  if (language === 'python') {
    const py = process.env.CODE_MENTOR_PYTHON || 'python';
    const res = await execCapture(py, ['-m', 'py_compile', filePath], cwd);
    if (res.notFound) {
      return { ok: true, available: false, errorMessage: '', line: null, column: null };
    }
    const loc = parseLineCol('python', res.output);
    return {
      ok: res.ok,
      available: true,
      errorMessage: res.ok ? '' : res.output,
      line: loc.line,
      column: loc.column,
    };
  }

  if (language === 'java') {
    const javac = process.env.CODE_MENTOR_JAVAC || 'javac';
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-vscode-java-'));
    try {
      const res = await execCapture(javac, ['-encoding', 'UTF-8', '-d', tmpOut, filePath], cwd);
      if (res.notFound) {
        return { ok: true, available: false, errorMessage: '', line: null, column: null };
      }
      const loc = parseLineCol('java', res.output);
      return {
        ok: res.ok,
        available: true,
        errorMessage: res.ok ? '' : res.output,
        line: loc.line,
        column: loc.column,
      };
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  }

  return { ok: true, available: false, errorMessage: '', line: null, column: null };
}
