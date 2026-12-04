import * as vscode from 'vscode';
import type { SupportedLanguage } from '@code-mentor/shared';
import type { CoreBridge } from './coreBridge';
import { runLocalCompilerCheck } from './localChecker';
import type { MentorWebviewManager } from './webviewProvider';

const SUPPORTED_LANG_MAP: Record<string, SupportedLanguage> = {
  c: 'c',
  cpp: 'c',
  python: 'python',
  java: 'java',
};

export function mapVscodeLanguage(langId: string): SupportedLanguage | null {
  return SUPPORTED_LANG_MAP[langId] ?? null;
}

/** 提取出错行前后各 18 行代码上下文（带行号） */
function extractCodeContext(doc: vscode.TextDocument, targetLineZeroBased: number): string {
  const start = Math.max(0, targetLineZeroBased - 18);
  const end = Math.min(doc.lineCount - 1, targetLineZeroBased + 18);
  const lines: string[] = [];
  for (let i = start; i <= end; i++) {
    lines.push(`${i + 1}: ${doc.lineAt(i).text}`);
  }
  return lines.join('\n');
}

/** 负责监听保存报错（原生诊断 + 本机编译器兜底自动检错）、提供小灯泡一键讲解、捕获终端报错 */
export class DiagnosticAndTerminalWatcher implements vscode.CodeActionProvider, vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly failedFiles = new Set<string>();
  private readonly saveDebounce = new Map<string, NodeJS.Timeout>();
  private readonly localDiagnostics: vscode.DiagnosticCollection;

  constructor(
    private readonly bridge: CoreBridge,
    private readonly webviews: MentorWebviewManager,
  ) {
    this.localDiagnostics = vscode.languages.createDiagnosticCollection('codeMentor');
    this.disposables.push(this.localDiagnostics);
    // 1. 注册 C / C++ / Python / Java 小灯泡快速操作
    this.disposables.push(
      vscode.languages.registerCodeActionsProvider(
        ['c', 'cpp', 'python', 'java'],
        this,
        { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] },
      ),
    );

    // 2. 监听文件保存事件（防抖 400ms 等待语言服务刷新诊断）
    this.disposables.push(
      vscode.workspace.onDidSaveTextDocument((doc) => {
        const lang = mapVscodeLanguage(doc.languageId);
        if (!lang) return;
        const auto = vscode.workspace
          .getConfiguration('codeMentor')
          .get<boolean>('autoAnalyzeOnSave', true);
        if (!auto) return;

        const key = doc.uri.toString();
        const prev = this.saveDebounce.get(key);
        if (prev) clearTimeout(prev);

        const timer = setTimeout(() => {
          this.saveDebounce.delete(key);
          void this.inspectDocumentErrors(doc, lang, false);
        }, 450);
        this.saveDebounce.set(key, timer);
      }),
    );

    // 3. 兼容 VS Code Shell Integration 终端命令报错捕获（低版本自动跳过不崩溃）
    const winAny = vscode.window as unknown as {
      onDidEndTerminalShellExecution?: (
        listener: (e: {
          execution: { commandLine?: { value?: string }; read?: () => AsyncIterable<string> };
          exitCode?: number;
        }) => void,
      ) => vscode.Disposable;
    };

    if (typeof winAny.onDidEndTerminalShellExecution === 'function') {
      this.disposables.push(
        winAny.onDidEndTerminalShellExecution((event) => {
          if (event.exitCode && event.exitCode !== 0) {
            const cmdLine = event.execution.commandLine?.value || '';
            if (/\b(gcc|g\+\+|clang|python|python3|py|javac|java)\b/i.test(cmdLine)) {
              void this.handleFailedTerminalCommand(cmdLine, event.exitCode);
            }
          }
        }),
      );
    }
  }

  /** 小灯泡快捷菜单：遇到任意 Error 诊断时提供一键“新手讲解” */
  provideCodeActions(
    document: vscode.TextDocument,
    _range: vscode.Range,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    const errors = context.diagnostics.filter(
      (d) => d.severity === vscode.DiagnosticSeverity.Error,
    );
    if (errors.length === 0) return [];

    const primary = errors[0];
    const action = new vscode.CodeAction(
      'CodeMentor: 用新手视角讲解这个错误',
      vscode.CodeActionKind.QuickFix,
    );
    action.diagnostics = [primary];
    action.command = {
      command: 'codeMentor.explainCurrentError',
      title: '用新手视角讲解这个错误',
      arguments: [document.uri, primary],
    };
    return [action];
  }

  /** 检查并上报文档错误：优先读取 IDE 诊断，若无语言扩展则自动调用本机 gcc/python/javac 静默检错并画红波浪线 */
  async inspectDocumentErrors(
    doc: vscode.TextDocument,
    language: SupportedLanguage,
    manual: boolean,
    specificDiag?: vscode.Diagnostic,
  ): Promise<void> {
    const externalDiags = vscode.languages
      .getDiagnostics(doc.uri)
      .filter(
        (d) =>
          d.severity === vscode.DiagnosticSeverity.Error && d.source !== 'CodeMentor',
      );

    let target = specificDiag || externalDiags[0];
    let errorMessage = target?.message || '';
    let lineZero = target ? target.range.start.line : 0;
    let colOne = target ? target.range.start.character + 1 : undefined;
    let sourceKind: 'diagnostic' | 'compile' | 'manual' = manual ? 'manual' : 'diagnostic';

    // 若 IDE 自身没有语言服务报错（例如未装 C/Python/Java 扩展），自动调用本机编译器静默检错
    if (!target) {
      const localCheck = await runLocalCompilerCheck(doc.uri.fsPath, language);
      if (localCheck.available && !localCheck.ok && localCheck.errorMessage) {
        errorMessage = localCheck.errorMessage;
        const safeLine = Math.max(
          0,
          Math.min(doc.lineCount - 1, (localCheck.line ?? 1) - 1),
        );
        lineZero = safeLine;
        colOne = localCheck.column ?? 1;
        sourceKind = manual ? 'manual' : 'compile';

        // 在 VS Code 编辑器里直接画出红波浪线，方便新手一眼定位 + 点小灯泡讲解
        const lineRange = doc.lineAt(safeLine).range;
        const diag = new vscode.Diagnostic(
          lineRange,
          errorMessage.split(/\r?\n/)[0].slice(0, 220),
          vscode.DiagnosticSeverity.Error,
        );
        diag.source = 'CodeMentor';
        this.localDiagnostics.set(doc.uri, [diag]);
        target = diag;
      } else {
        this.localDiagnostics.delete(doc.uri);
      }
    } else {
      this.localDiagnostics.delete(doc.uri);
    }

    const fileKey = doc.uri.fsPath;

    if (!target || !errorMessage) {
      if (this.failedFiles.has(fileKey)) {
        this.failedFiles.delete(fileKey);
        await this.bridge.reportCleanCompile(language, fileKey);
      } else if (manual) {
        vscode.window.showInformationMessage('当前文件暂未检测到语法或编译报错。');
      }
      return;
    }

    this.failedFiles.add(fileKey);
    const contextText = extractCodeContext(doc, lineZero);

    const mistake = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: 'CodeMentor 正在结合历史经验生成新手讲解...',
      },
      () =>
        this.bridge.analyzeError({
          language,
          filePath: fileKey,
          line: lineZero + 1,
          column: colOne,
          errorMessage,
          codeContext: contextText,
          source: sourceKind,
          editor: 'vscode',
          forceRefresh: manual,
        }),
    );

    if (!mistake) return;

    if (manual) {
      await this.webviews.openFullPanel('explain');
      return;
    }

    const choice = await vscode.window.showWarningMessage(
      `CodeMentor：${mistake.explanation.plainTranslation.slice(0, 72)}`,
      '查看详细新手讲解',
      '查看知识图谱',
    );
    if (choice === '查看详细新手讲解') {
      await this.webviews.openFullPanel('explain');
    } else if (choice === '查看知识图谱') {
      await this.webviews.openFullPanel('graph');
    }
  }

  private async handleFailedTerminalCommand(cmdLine: string, exitCode: number): Promise<void> {
    const activeEditor = vscode.window.activeTextEditor;
    const doc = activeEditor?.document;
    const lang =
      (doc ? mapVscodeLanguage(doc.languageId) : null) ||
      (/\b(python|python3|py)\b/i.test(cmdLine)
        ? 'python'
        : /\b(javac|java)\b/i.test(cmdLine)
          ? 'java'
          : 'c');

    const mistake = await this.bridge.analyzeError({
      language: lang,
      filePath: doc?.uri.fsPath || 'terminal',
      errorMessage: `终端命令执行失败（退出码 ${exitCode}）：${cmdLine}`,
      codeContext: doc ? extractCodeContext(doc, activeEditor?.selection.active.line || 0) : '',
      source: 'runtime',
      editor: 'vscode',
    });

    if (mistake) {
      const action = await vscode.window.showWarningMessage(
        `终端运行出错：${mistake.explanation.plainTranslation.slice(0, 68)}`,
        '打开新手讲解',
      );
      if (action === '打开新手讲解') {
        await this.webviews.openFullPanel('explain');
      }
    }
  }

  dispose(): void {
    for (const timer of this.saveDebounce.values()) {
      clearTimeout(timer);
    }
    this.saveDebounce.clear();
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
