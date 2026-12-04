import fs from 'node:fs';
import path from 'node:path';
import {
  MENTOR_TOKEN_HEADER,
  type AnalyzeErrorRequest,
  type MistakeRecord,
} from '@code-mentor/shared';
import { readCodeContext, syntaxCheckFile } from './runner.js';

const WATCH_EXTENSIONS = new Set(['.c', '.cpp', '.cc', '.cxx', '.py', '.java']);

export interface WatcherConnection {
  baseUrl: string;
  token: string;
}

/** 终端输出简洁可读的新手四段式讲解摘要 */
export function printNoviceSummary(mistake: MistakeRecord): void {
  const e = mistake.explanation;
  console.log('\n================ CodeMentor 新手讲解 ================');
  console.log(`文件：${mistake.filePath}${mistake.line ? `:${mistake.line}` : ''} [${mistake.language}]`);
  console.log(`【人话翻译】${e.plainTranslation}`);
  console.log(`【底层原因】${e.rootCause}`);
  console.log('【修改思路】');
  e.fixSteps.forEach((step, idx) => console.log(`  ${idx + 1}. ${step}`));
  console.log(`【避坑口诀】${e.pitfallTip}`);
  console.log('（完整参考 Diff 与知识图谱高亮已在本地浏览器看板实时更新）');
  console.log('=====================================================\n');
}

export async function reportErrorToCore(
  conn: WatcherConnection,
  payload: AnalyzeErrorRequest,
): Promise<MistakeRecord | null> {
  const res = await fetch(`${conn.baseUrl}/api/errors/analyze`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [MENTOR_TOKEN_HEADER]: conn.token,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.error(`[CodeMentor CLI] 上报分析失败 (${res.status}): ${text}`);
    return null;
  }
  const data = (await res.json()) as { mistake: MistakeRecord };
  return data.mistake;
}

export async function reportCleanCompileToCore(
  conn: WatcherConnection,
  language: AnalyzeErrorRequest['language'],
  filePath: string,
): Promise<void> {
  await fetch(`${conn.baseUrl}/api/errors/clean-compile`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [MENTOR_TOKEN_HEADER]: conn.token,
    },
    body: JSON.stringify({ language, filePath, editor: 'cli' }),
  }).catch(() => {
    // 忽略上报网络瞬断
  });
}

/** 启动老旧编辑器通用的文件保存监听（兼容 Dev-C++ / Code::Blocks / Notepad++ / Vim 等） */
export function startDirectoryWatcher(
  targetDir: string,
  conn: WatcherConnection,
): fs.FSWatcher {
  const absDir = path.resolve(targetDir);
  const timers = new Map<string, NodeJS.Timeout>();
  const failedFiles = new Set<string>();

  console.log(`[CodeMentor Watch] 正在监听目录：${absDir}`);
  console.log('[CodeMentor Watch] 在任意编辑器（如 Dev-C++ / Notepad++ / Vim）保存 .c/.cpp/.py/.java 即可自动检错讲解。');

  const watcher = fs.watch(absDir, { recursive: true }, (_eventType, filename) => {
    if (!filename) return;
    const fullPath = path.join(absDir, filename.toString());
    const ext = path.extname(fullPath).toLowerCase();
    if (!WATCH_EXTENSIONS.has(ext)) return;
    if (fullPath.includes('node_modules') || fullPath.includes('.git')) return;

    const prev = timers.get(fullPath);
    if (prev) clearTimeout(prev);

    const timer = setTimeout(async () => {
      timers.delete(fullPath);
      if (!fs.existsSync(fullPath)) return;

      const check = await syntaxCheckFile(fullPath);
      if (!check) return;

      if (!check.ok && check.errorMessage) {
        failedFiles.add(fullPath);
        const context = readCodeContext(fullPath);
        const mistake = await reportErrorToCore(conn, {
          language: check.language,
          filePath: fullPath,
          errorMessage: check.errorMessage,
          codeContext: context,
          source: check.source,
          editor: 'cli',
        });
        if (mistake) {
          printNoviceSummary(mistake);
        }
      } else if (check.ok && failedFiles.has(fullPath)) {
        failedFiles.delete(fullPath);
        console.log(`[CodeMentor Watch] ✓ 已修复并通过语法检查：${path.basename(fullPath)}`);
        await reportCleanCompileToCore(conn, check.language, fullPath);
      }
    }, 500);

    timers.set(fullPath, timer);
  });

  return watcher;
}
