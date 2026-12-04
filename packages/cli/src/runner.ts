import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { SupportedLanguage } from '@code-mentor/shared';
import { detectLanguageFromPath } from '@code-mentor/core';

const execFileAsync = promisify(execFile);

export interface CheckOrRunResult {
  ok: boolean;
  language: SupportedLanguage;
  source: 'compile' | 'runtime';
  stdout: string;
  stderr: string;
  errorMessage: string;
  exitCode: number;
}

/** 读取出错文件附近的代码上下文（带行号，限制长度保护 Token） */
export function readCodeContext(filePath: string, aroundLine?: number | null): string {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const lines = content.split(/\r?\n/);
    if (!aroundLine || aroundLine <= 0) {
      return lines
        .slice(0, 60)
        .map((l, idx) => `${idx + 1}: ${l}`)
        .join('\n');
    }
    const start = Math.max(0, aroundLine - 15);
    const end = Math.min(lines.length, aroundLine + 15);
    return lines
      .slice(start, end)
      .map((l, idx) => `${start + idx + 1}: ${l}`)
      .join('\n');
  } catch {
    return '';
  }
}

async function runCommandCapture(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs = 15_000,
): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd,
      timeout: timeoutMs,
      encoding: 'utf8',
      windowsHide: true,
    });
    return { ok: true, stdout, stderr, exitCode: 0 };
  } catch (err) {
    const e = err as {
      stdout?: string;
      stderr?: string;
      code?: number | string;
      message?: string;
    };
    const exitCode = typeof e.code === 'number' ? e.code : 1;
    const stderr = e.stderr || e.message || '命令执行失败';
    return {
      ok: false,
      stdout: e.stdout || '',
      stderr,
      exitCode,
    };
  }
}

/** 针对单个源码文件执行极速语法/编译检查（供老旧编辑器保存监听使用） */
export async function syntaxCheckFile(filePath: string): Promise<CheckOrRunResult | null> {
  const ext = path.extname(filePath).toLowerCase();
  const language = detectLanguageFromPath(filePath);
  const cwd = path.dirname(filePath);

  if (ext === '.c' || ext === '.cpp' || ext === '.cc' || ext === '.cxx') {
    const compiler =
      ext === '.c'
        ? process.env.CODE_MENTOR_GCC || 'gcc'
        : process.env.CODE_MENTOR_GXX || 'g++';
    const res = await runCommandCapture(compiler, ['-fsyntax-only', '-Wall', filePath], cwd);
    const errText = (res.stderr || res.stdout).trim();
    return {
      ok: res.ok,
      language: 'c',
      source: 'compile',
      stdout: res.stdout,
      stderr: res.stderr,
      errorMessage: res.ok ? '' : errText,
      exitCode: res.exitCode,
    };
  }

  if (ext === '.py' || ext === '.pyw') {
    const pythonCmd = process.env.CODE_MENTOR_PYTHON || 'python';
    const res = await runCommandCapture(pythonCmd, ['-m', 'py_compile', filePath], cwd);
    return {
      ok: res.ok,
      language: 'python',
      source: 'compile',
      stdout: res.stdout,
      stderr: res.stderr,
      errorMessage: res.ok ? '' : (res.stderr || res.stdout).trim(),
      exitCode: res.exitCode,
    };
  }

  if (ext === '.java') {
    const javacCmd = process.env.CODE_MENTOR_JAVAC || 'javac';
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-java-'));
    try {
      const res = await runCommandCapture(javacCmd, ['-encoding', 'UTF-8', '-d', tmpOut, filePath], cwd);
      return {
        ok: res.ok,
        language: 'java',
        source: 'compile',
        stdout: res.stdout,
        stderr: res.stderr,
        errorMessage: res.ok ? '' : (res.stderr || res.stdout).trim(),
        exitCode: res.exitCode,
      };
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  }

  return language === 'general' ? null : null;
}

/** 包装编译并运行 C / C++ / Python / Java 文件，捕获编译或运行时错误 */
export async function compileAndRunFile(filePath: string): Promise<CheckOrRunResult> {
  const absPath = path.resolve(filePath);
  const ext = path.extname(absPath).toLowerCase();
  const cwd = path.dirname(absPath);

  if (ext === '.py' || ext === '.pyw') {
    const pythonCmd = process.env.CODE_MENTOR_PYTHON || 'python';
    const res = await runCommandCapture(pythonCmd, [absPath], cwd, 20_000);
    return {
      ok: res.ok,
      language: 'python',
      source: 'runtime',
      stdout: res.stdout,
      stderr: res.stderr,
      errorMessage: res.ok ? '' : (res.stderr || res.stdout).trim(),
      exitCode: res.exitCode,
    };
  }

  if (ext === '.c' || ext === '.cpp' || ext === '.cc' || ext === '.cxx') {
    const compiler =
      ext === '.c'
        ? process.env.CODE_MENTOR_GCC || 'gcc'
        : process.env.CODE_MENTOR_GXX || 'g++';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-c-'));
    const outBin = path.join(tmpDir, process.platform === 'win32' ? 'prog.exe' : 'prog');
    try {
      const comp = await runCommandCapture(compiler, [absPath, '-o', outBin], cwd, 20_000);
      if (!comp.ok) {
        return {
          ok: false,
          language: 'c',
          source: 'compile',
          stdout: comp.stdout,
          stderr: comp.stderr,
          errorMessage: (comp.stderr || comp.stdout).trim(),
          exitCode: comp.exitCode,
        };
      }
      const run = await runCommandCapture(outBin, [], cwd, 15_000);
      const segfaultHint =
        !run.ok && (run.exitCode === 3221225477 || run.exitCode === -1073741819 || run.exitCode === 139)
          ? 'Segmentation fault (程序发生非法内存访问/段错误，退出码 0xC0000005)'
          : '';
      return {
        ok: run.ok,
        language: 'c',
        source: 'runtime',
        stdout: run.stdout,
        stderr: run.stderr,
        errorMessage: run.ok
          ? ''
          : (segfaultHint || run.stderr || `程序异常退出（退出码 ${run.exitCode}）`).trim(),
        exitCode: run.exitCode,
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  if (ext === '.java') {
    const javacCmd = process.env.CODE_MENTOR_JAVAC || 'javac';
    const javaCmd = process.env.CODE_MENTOR_JAVA || 'java';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-java-run-'));
    try {
      const comp = await runCommandCapture(
        javacCmd,
        ['-encoding', 'UTF-8', '-d', tmpDir, absPath],
        cwd,
        20_000,
      );
      if (!comp.ok) {
        return {
          ok: false,
          language: 'java',
          source: 'compile',
          stdout: comp.stdout,
          stderr: comp.stderr,
          errorMessage: (comp.stderr || comp.stdout).trim(),
          exitCode: comp.exitCode,
        };
      }
      const className = path.basename(absPath, '.java');
      const run = await runCommandCapture(javaCmd, ['-cp', tmpDir, className], cwd, 15_000);
      return {
        ok: run.ok,
        language: 'java',
        source: 'runtime',
        stdout: run.stdout,
        stderr: run.stderr,
        errorMessage: run.ok ? '' : (run.stderr || run.stdout).trim(),
        exitCode: run.exitCode,
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  throw new Error(`暂不支持直接运行此文件类型：${ext}`);
}
