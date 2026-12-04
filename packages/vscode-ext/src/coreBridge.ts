import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import {
  DEFAULT_CORE_HOST,
  DEFAULT_CORE_PORT,
  MENTOR_TOKEN_HEADER,
  type AnalyzeErrorRequest,
  type MistakeRecord,
  type SupportedLanguage,
} from '@code-mentor/shared';

const SECRET_KEY_NAME = 'codeMentor.activeModelApiKey';

/** 负责连接或自动拉起本地 CodeMentor Core 服务，并与 VS Code SecretStorage 同步密钥 */
export class CoreBridge implements vscode.Disposable {
  private child: ChildProcess | null = null;
  private cachedToken = '';

  constructor(private readonly context: vscode.ExtensionContext) {}

  getPort(): number {
    return vscode.workspace
      .getConfiguration('codeMentor')
      .get<number>('corePort', DEFAULT_CORE_PORT);
  }

  getBaseUrl(): string {
    return `http://${DEFAULT_CORE_HOST}:${this.getPort()}`;
  }

  getAuthToken(): string {
    if (this.cachedToken) return this.cachedToken;
    const home = process.env.CODE_MENTOR_HOME?.trim() || path.join(os.homedir(), '.code-mentor');
    const tokenPath = path.join(home, 'auth.token');
    if (fs.existsSync(tokenPath)) {
      this.cachedToken = fs.readFileSync(tokenPath, 'utf8').trim();
    }
    return this.cachedToken;
  }

  async isHealthy(): Promise<boolean> {
    try {
      const res = await fetch(`${this.getBaseUrl()}/api/health`);
      return res.ok;
    } catch {
      return false;
    }
  }

  async ensureStarted(): Promise<boolean> {
    if (await this.isHealthy()) {
      await this.syncSecretKeyToCore();
      return true;
    }

    const autoStart = vscode.workspace
      .getConfiguration('codeMentor')
      .get<boolean>('autoStartCore', true);
    if (!autoStart) {
      return false;
    }

    const coreScript = path.join(this.context.extensionPath, 'dist', 'core-server.mjs');
    if (!fs.existsSync(coreScript)) {
      return false;
    }

    const port = this.getPort();
    this.child = spawn('node', [coreScript], {
      env: {
        ...process.env,
        CODE_MENTOR_HOST: DEFAULT_CORE_HOST,
        CODE_MENTOR_PORT: String(port),
      },
      stdio: 'ignore',
      windowsHide: true,
    });

    this.child.on('exit', () => {
      this.child = null;
    });

    // 轮询等待本地引擎就绪（最多 5 秒）
    for (let i = 0; i < 25; i++) {
      await new Promise((r) => setTimeout(r, 200));
      if (await this.isHealthy()) {
        this.cachedToken = '';
        await this.syncSecretKeyToCore();
        return true;
      }
    }
    return false;
  }

  /** 将用户在 VS Code SecretStorage 中安全存储的 API Key 注入 Core 运行时内存 */
  async syncSecretKeyToCore(): Promise<void> {
    const storedKey = await this.context.secrets.get(SECRET_KEY_NAME);
    const token = this.getAuthToken();
    if (!storedKey || !token) return;

    await fetch(`${this.getBaseUrl()}/api/models/runtime-key`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [MENTOR_TOKEN_HEADER]: token,
      },
      body: JSON.stringify({ apiKey: storedKey }),
    }).catch(() => {
      // 忽略瞬时连接失败
    });
  }

  /** 弹出密码输入框安全存储 API Key（不写入 settings.json） */
  async promptAndStoreApiKey(): Promise<void> {
    const key = await vscode.window.showInputBox({
      title: 'CodeMentor: 安全设置模型 API Key',
      prompt: '请输入 DeepSeek / OpenAI 等兼容模型的 API Key（仅加密存入 VS Code 系统凭据库）',
      password: true,
      ignoreFocusOut: true,
      placeHolder: 'sk-...',
    });
    if (key === undefined) return;

    const trimmed = key.trim();
    if (!trimmed) {
      await this.context.secrets.delete(SECRET_KEY_NAME);
      vscode.window.showInformationMessage('已清除 VS Code 凭据库中保存的 CodeMentor API Key。');
      return;
    }

    await this.context.secrets.store(SECRET_KEY_NAME, trimmed);
    const ready = await this.ensureStarted();
    if (ready) {
      await this.syncSecretKeyToCore();
    }
    vscode.window.showInformationMessage('API Key 已安全存入系统凭据库并同步至本地引擎。');
  }

  async analyzeError(payload: AnalyzeErrorRequest): Promise<MistakeRecord | null> {
    const ready = await this.ensureStarted();
    if (!ready) return null;

    const token = this.getAuthToken();
    const res = await fetch(`${this.getBaseUrl()}/api/errors/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [MENTOR_TOKEN_HEADER]: token,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as { mistake: MistakeRecord };
    return data.mistake;
  }

  async reportCleanCompile(language: SupportedLanguage, filePath: string): Promise<void> {
    const token = this.getAuthToken();
    if (!token) return;
    await fetch(`${this.getBaseUrl()}/api/errors/clean-compile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [MENTOR_TOKEN_HEADER]: token,
      },
      body: JSON.stringify({ language, filePath, editor: 'vscode' }),
    }).catch(() => {
      // ignore
    });
  }

  dispose(): void {
    if (this.child) {
      this.child.kill();
      this.child = null;
    }
  }
}
