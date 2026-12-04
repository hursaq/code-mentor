#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CORE_HOST,
  DEFAULT_CORE_PORT,
} from '@code-mentor/shared';
import {
  SecretStore,
  startCoreServer,
  type RunningCoreServer,
} from '@code-mentor/core';
import {
  printNoviceSummary,
  reportCleanCompileToCore,
  reportErrorToCore,
  startDirectoryWatcher,
  type WatcherConnection,
} from './fileWatcher.js';
import { compileAndRunFile, readCodeContext } from './runner.js';

function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // 忽略无图形界面环境
  }
}

async function ensureCoreConnection(port: number): Promise<{
  conn: WatcherConnection;
  ownedServer: RunningCoreServer | null;
}> {
  const baseUrl = `http://${DEFAULT_CORE_HOST}:${port}`;
  const secretStore = new SecretStore();
  const token = secretStore.getAuthToken();

  try {
    const res = await fetch(`${baseUrl}/api/health`);
    if (res.ok) {
      return { conn: { baseUrl, token }, ownedServer: null };
    }
  } catch {
    // 服务尚未运行，自动就地拉起
  }

  const running = await startCoreServer({ host: DEFAULT_CORE_HOST, port });
  console.log(`[CodeMentor] 本地核心引擎已自动启动：${running.url}`);
  return {
    conn: { baseUrl: running.url, token: running.authToken },
    ownedServer: running,
  };
}

function printHelp(): void {
  console.log(`CodeMentor 跨编辑器伴侣 CLI（支持 Dev-C++ / Code::Blocks / Notepad++ / Vim 等）

用法：
  code-mentor start [--port 4789] [--no-open]   启动本地核心服务与知识图谱 Web 看板
  code-mentor watch [目录] [--port 4789]        监听目录文件保存，自动检错并推送新手讲解
  code-mentor run <源码文件> [--port 4789]      编译并运行 .c/.cpp/.py/.java，出错自动讲解与入库
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === '-h' || cmd === '--help') {
    printHelp();
    return;
  }

  const portIdx = args.indexOf('--port');
  const port = portIdx >= 0 && args[portIdx + 1] ? Number(args[portIdx + 1]) : DEFAULT_CORE_PORT;
  const noOpen = args.includes('--no-open');

  if (cmd === 'start') {
    const { conn, ownedServer } = await ensureCoreConnection(port);
    console.log(`[CodeMentor] 看板地址：${conn.baseUrl}`);
    if (!noOpen) openBrowser(conn.baseUrl);
    if (!ownedServer) {
      console.log('[CodeMentor] 核心服务已在后台运行。');
    }
    return;
  }

  if (cmd === 'watch') {
    const targetDir =
      args[1] && !args[1].startsWith('--') ? args[1] : process.cwd();
    if (!fs.existsSync(targetDir)) {
      console.error(`目录不存在：${targetDir}`);
      process.exit(1);
    }
    const { conn, ownedServer } = await ensureCoreConnection(port);
    console.log(`[CodeMentor] 看板地址：${conn.baseUrl}`);
    if (!noOpen) openBrowser(conn.baseUrl);

    const watcher = startDirectoryWatcher(targetDir, conn);
    const cleanup = async () => {
      watcher.close();
      if (ownedServer) await ownedServer.close();
      process.exit(0);
    };
    process.on('SIGINT', cleanup);
    process.on('SIGTERM', cleanup);
    return;
  }

  if (cmd === 'run') {
    const fileArg = args[1];
    if (!fileArg || fileArg.startsWith('--')) {
      console.error('请指定要运行的源码文件，例如：code-mentor run main.c');
      process.exit(1);
    }
    const absFile = path.resolve(fileArg);
    if (!fs.existsSync(absFile)) {
      console.error(`文件不存在：${absFile}`);
      process.exit(1);
    }

    const { conn, ownedServer } = await ensureCoreConnection(port);
    const result = await compileAndRunFile(absFile);

    if (result.stdout) {
      process.stdout.write(result.stdout);
    }

    if (result.ok) {
      console.log(`\n[CodeMentor Run] ✓ 运行成功（${path.basename(absFile)}）`);
      await reportCleanCompileToCore(conn, result.language, absFile);
    } else {
      if (result.stderr) {
        process.stderr.write(result.stderr + '\n');
      }
      const mistake = await reportErrorToCore(conn, {
        language: result.language,
        filePath: absFile,
        errorMessage: result.errorMessage,
        codeContext: readCodeContext(absFile),
        source: result.source,
        editor: 'cli',
      });
      if (mistake) {
        printNoviceSummary(mistake);
      }
      if (ownedServer) await ownedServer.close();
      process.exit(result.exitCode || 1);
    }

    if (ownedServer) await ownedServer.close();
    return;
  }

  console.error(`未知命令：${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error('[CodeMentor CLI] 执行出错：', err instanceof Error ? err.message : err);
  process.exit(1);
});
