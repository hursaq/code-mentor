import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import type { CoreBridge } from './coreBridge';

type TabName = 'graph' | 'explain' | 'review' | 'settings';

/** 生成加载本地 media/web 看板的安全 WebView HTML */
function buildWebviewHtml(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  apiBase: string,
  token: string,
  initialTab: TabName,
): string {
  const webRoot = path.join(extensionUri.fsPath, 'media', 'web');
  const htmlPath = path.join(webRoot, 'index.html');

  if (!fs.existsSync(htmlPath)) {
    return `<!DOCTYPE html><html lang="zh-CN"><body style="background:#0e0f11;color:#eceff4;font-family:sans-serif;padding:24px;">
      <h3>CodeMentor Web 看板资源未找到</h3>
      <p>请确认已执行 <code>npm run build</code> 构建前端资源。</p>
    </body></html>`;
  }

  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'web', 'styles.css'));
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'web', 'app.js'));

  const csp = [
    `default-src 'none'`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `script-src ${webview.cspSource} 'unsafe-inline'`,
    `connect-src ${apiBase}`,
    `img-src ${webview.cspSource} data:`,
  ].join('; ');

  let html = fs.readFileSync(htmlPath, 'utf8');
  html = html.replace('./styles.css', styleUri.toString());
  html = html.replace('./app.js', scriptUri.toString());

  const bootScript = `
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <script>
      window.__MENTOR_BOOT__ = ${JSON.stringify({ apiBase, token })};
      if (${JSON.stringify(initialTab)} && !window.location.search.includes('tab=')) {
        try { history.replaceState(null, '', '?tab=' + ${JSON.stringify(initialTab)}); } catch {}
      }
    </script>
  `;
  html = html.replace('</head>', `${bootScript}\n</head>`);
  return html;
}

/** 侧边栏与主编辑区全屏 WebView 管理器 */
export class MentorWebviewManager implements vscode.WebviewViewProvider {
  private sidebarView: vscode.WebviewView | null = null;
  private fullPanel: vscode.WebviewPanel | null = null;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly bridge: CoreBridge,
  ) {}

  async resolveWebviewView(webviewView: vscode.WebviewView): Promise<void> {
    this.sidebarView = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')],
    };

    const ready = await this.bridge.ensureStarted();
    if (!ready) {
      webviewView.webview.html = `<body style="background:#0e0f11;color:#eab338;padding:16px;font-family:sans-serif;">
        <p>未能连接到本地 CodeMentor 核心引擎（${this.bridge.getBaseUrl()}）。</p>
        <p>请确认本机已安装 Node.js 24+，或手动运行 <code>code-mentor start</code>。</p>
      </body>`;
      return;
    }

    webviewView.webview.html = buildWebviewHtml(
      webviewView.webview,
      this.context.extensionUri,
      this.bridge.getBaseUrl(),
      this.bridge.getAuthToken(),
      'explain',
    );
  }

  /** 在主编辑区打开全屏 CodeMentor 面板（适合宽屏浏览知识图谱与复习） */
  async openFullPanel(tab: TabName = 'graph'): Promise<void> {
    const ready = await this.bridge.ensureStarted();
    if (!ready) {
      vscode.window.showWarningMessage(
        `无法启动本地 CodeMentor 核心引擎，请确认 Node.js 环境可用（目标地址：${this.bridge.getBaseUrl()}）。`,
      );
      return;
    }

    const titleMap: Record<TabName, string> = {
      graph: 'CodeMentor · 知识图谱',
      explain: 'CodeMentor · 新手讲解',
      review: 'CodeMentor · 易错复习',
      settings: 'CodeMentor · 模型设置',
    };

    if (this.fullPanel) {
      this.fullPanel.title = titleMap[tab];
      this.fullPanel.reveal(vscode.ViewColumn.Beside);
      this.fullPanel.webview.html = buildWebviewHtml(
        this.fullPanel.webview,
        this.context.extensionUri,
        this.bridge.getBaseUrl(),
        this.bridge.getAuthToken(),
        tab,
      );
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'codeMentorFullPanel',
      titleMap[tab],
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')],
      },
    );

    panel.webview.html = buildWebviewHtml(
      panel.webview,
      this.context.extensionUri,
      this.bridge.getBaseUrl(),
      this.bridge.getAuthToken(),
      tab,
    );

    panel.onDidDispose(() => {
      this.fullPanel = null;
    });
    this.fullPanel = panel;
  }
}
