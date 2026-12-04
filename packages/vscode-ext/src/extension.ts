import * as vscode from 'vscode';
import { CoreBridge } from './coreBridge';
import {
  DiagnosticAndTerminalWatcher,
  mapVscodeLanguage,
} from './diagnosticWatcher';
import { MentorWebviewManager } from './webviewProvider';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const bridge = new CoreBridge(context);
  const webviews = new MentorWebviewManager(context, bridge);
  const watcher = new DiagnosticAndTerminalWatcher(bridge, webviews);

  // 状态栏常驻快捷入口
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  statusBar.text = '$(mortar-board) CodeMentor';
  statusBar.tooltip = '点击打开 CodeMentor 新手知识图谱与错题复习';
  statusBar.command = 'codeMentor.openGraph';
  statusBar.show();

  context.subscriptions.push(
    bridge,
    watcher,
    statusBar,
    vscode.window.registerWebviewViewProvider('codeMentor.sidebarView', webviews),
    vscode.commands.registerCommand('codeMentor.openGraph', () => webviews.openFullPanel('graph')),
    vscode.commands.registerCommand('codeMentor.openReview', () => webviews.openFullPanel('review')),
    vscode.commands.registerCommand('codeMentor.openSettings', () =>
      webviews.openFullPanel('settings'),
    ),
    vscode.commands.registerCommand('codeMentor.setApiKey', () => bridge.promptAndStoreApiKey()),
    vscode.commands.registerCommand(
      'codeMentor.explainCurrentError',
      async (uri?: vscode.Uri, diagnostic?: vscode.Diagnostic) => {
        const editor = vscode.window.activeTextEditor;
        const doc = uri ? await vscode.workspace.openTextDocument(uri) : editor?.document;
        if (!doc) {
          await webviews.openFullPanel('explain');
          return;
        }
        const lang = mapVscodeLanguage(doc.languageId) || 'general';
        await watcher.inspectDocumentErrors(doc, lang, true, diagnostic);
      },
    ),
  );

  // 后台尝试拉起本地核心引擎（不阻塞 VS Code 启动）
  void bridge.ensureStarted();
}

export function deactivate(): void {
  // 资源清理已由 context.subscriptions 托管
}
