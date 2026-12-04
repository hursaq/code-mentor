import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { ModelPresetPublic, SaveModelPresetRequest } from '@code-mentor/shared';

interface StoredModelPreset {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  /** Windows 下为 DPAPI 密文（前缀 dpapi:），非 Windows 下为本地隔离文件存储 */
  encryptedApiKey: string;
  isActive: boolean;
}

interface StoredConfigFile {
  presets: StoredModelPreset[];
}

export interface ResolvedModelPreset {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  isActive: boolean;
}

const DEFAULT_PRESETS: StoredModelPreset[] = [
  {
    id: 'deepseek-chat',
    name: 'DeepSeek (推荐)',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    encryptedApiKey: '',
    isActive: true,
  },
  {
    id: 'openai-gpt',
    name: 'OpenAI GPT',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    encryptedApiKey: '',
    isActive: false,
  },
  {
    id: 'ollama-local',
    name: 'Ollama 本地模型',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5-coder:7b',
    encryptedApiKey: '',
    isActive: false,
  },
];

/** 获取 CodeMentor 本地数据目录（支持环境变量覆盖以便测试隔离） */
export function getMentorHomeDir(): string {
  const custom = process.env.CODE_MENTOR_HOME?.trim();
  const dir = custom || path.join(os.homedir(), '.code-mentor');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

/** 掩码化展示 API Key，严禁向前端或日志暴露明文 */
export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

/** 使用 Windows DPAPI 加密敏感字符串（仅当前 Windows 用户可解密） */
function protectSecret(plainText: string): string {
  if (!plainText) return '';
  if (process.platform === 'win32' && process.env.CODE_MENTOR_DISABLE_DPAPI !== '1') {
    try {
      const b64 = Buffer.from(plainText, 'utf8').toString('base64');
      const psScript = [
        'Add-Type -AssemblyName System.Security;',
        '$bytes = [Convert]::FromBase64String($env:CM_PLAIN_B64);',
        '$enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);',
        '[Convert]::ToBase64String($enc)',
      ].join(' ');
      const encrypted = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        {
          env: { ...process.env, CM_PLAIN_B64: b64 },
          encoding: 'utf8',
          timeout: 5000,
        },
      ).trim();
      if (encrypted) {
        return `dpapi:${encrypted}`;
      }
    } catch {
      // DPAPI 不可用时回退到本地隔离编码（不记录任何明文日志）
    }
  }
  return `local:${Buffer.from(plainText, 'utf8').toString('base64')}`;
}

/** 解密敏感字符串 */
function unprotectSecret(stored: string): string {
  if (!stored) return '';
  if (stored.startsWith('dpapi:') && process.platform === 'win32') {
    try {
      const payload = stored.slice('dpapi:'.length);
      const psScript = [
        'Add-Type -AssemblyName System.Security;',
        '$bytes = [Convert]::FromBase64String($env:CM_ENC_B64);',
        '$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);',
        '[Convert]::ToBase64String($dec)',
      ].join(' ');
      const plainB64 = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        {
          env: { ...process.env, CM_ENC_B64: payload },
          encoding: 'utf8',
          timeout: 5000,
        },
      ).trim();
      return plainB64 ? Buffer.from(plainB64, 'base64').toString('utf8') : '';
    } catch {
      return '';
    }
  }
  if (stored.startsWith('local:')) {
    return Buffer.from(stored.slice('local:'.length), 'base64').toString('utf8');
  }
  return '';
}

/** 本地安全凭据与模型预设管理器 */
export class SecretStore {
  private readonly homeDir: string;
  private readonly configPath: string;
  private readonly tokenPath: string;
  private readonly runtimeApiKeys = new Map<string, string>();
  private authToken: string;

  constructor(homeDir?: string) {
    this.homeDir = homeDir || getMentorHomeDir();
    if (!fs.existsSync(this.homeDir)) {
      fs.mkdirSync(this.homeDir, { recursive: true });
    }
    this.configPath = path.join(this.homeDir, 'models.json');
    this.tokenPath = path.join(this.homeDir, 'auth.token');
    this.authToken = this.loadOrCreateAuthToken();
    this.ensureConfigFile();
  }

  /** 获取本地服务访问令牌（供 CLI / VS Code 插件连接 Core 时鉴权） */
  getAuthToken(): string {
    return this.authToken;
  }

  private loadOrCreateAuthToken(): string {
    const envToken = process.env.CODE_MENTOR_TOKEN?.trim();
    if (envToken) return envToken;
    if (fs.existsSync(this.tokenPath)) {
      const existing = fs.readFileSync(this.tokenPath, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
    const token = crypto.randomBytes(24).toString('hex');
    fs.writeFileSync(this.tokenPath, token, { encoding: 'utf8', mode: 0o600 });
    return token;
  }

  private ensureConfigFile(): void {
    if (!fs.existsSync(this.configPath)) {
      const initial: StoredConfigFile = { presets: DEFAULT_PRESETS };
      fs.writeFileSync(this.configPath, JSON.stringify(initial, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
    }
  }

  private readConfig(): StoredConfigFile {
    this.ensureConfigFile();
    try {
      const raw = fs.readFileSync(this.configPath, 'utf8');
      const parsed = JSON.parse(raw) as StoredConfigFile;
      if (Array.isArray(parsed.presets) && parsed.presets.length > 0) {
        return parsed;
      }
    } catch {
      // 配置文件损坏时重置为默认无密钥模板
    }
    return { presets: [...DEFAULT_PRESETS] };
  }

  private writeConfig(cfg: StoredConfigFile): void {
    fs.writeFileSync(this.configPath, JSON.stringify(cfg, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  }

  /** 允许 VS Code 插件从 SecretStorage 注入内存级密钥（不额外落盘） */
  setRuntimeApiKey(presetId: string, apiKey: string): void {
    if (!apiKey.trim()) {
      this.runtimeApiKeys.delete(presetId);
    } else {
      this.runtimeApiKeys.set(presetId, apiKey.trim());
    }
  }

  private resolveKeyForPreset(preset: StoredModelPreset): string {
    const runtime = this.runtimeApiKeys.get(preset.id);
    if (runtime) return runtime;
    if (preset.encryptedApiKey) {
      const decrypted = unprotectSecret(preset.encryptedApiKey);
      if (decrypted) return decrypted;
    }
    // 支持通过环境变量注入当前激活预设的 Key
    if (preset.isActive && process.env.CODE_MENTOR_API_KEY?.trim()) {
      return process.env.CODE_MENTOR_API_KEY.trim();
    }
    return '';
  }

  /** 列出公开脱敏后的模型预设 */
  listPublicPresets(): ModelPresetPublic[] {
    const cfg = this.readConfig();
    return cfg.presets.map((p) => {
      const key = this.resolveKeyForPreset(p);
      return {
        id: p.id,
        name: p.name,
        baseUrl: p.baseUrl,
        model: p.model,
        hasApiKey: Boolean(key) || p.baseUrl.includes('127.0.0.1') || p.baseUrl.includes('localhost'),
        apiKeyMask: maskApiKey(key),
        isActive: p.isActive,
      };
    });
  }

  /** 获取当前激活的模型预设（含解密后的 Key，仅 Core 内部调用模型时使用） */
  getActivePreset(): ResolvedModelPreset | null {
    const cfg = this.readConfig();
    const active = cfg.presets.find((p) => p.isActive) || cfg.presets[0];
    if (!active) return null;
    const baseUrl = process.env.CODE_MENTOR_BASE_URL?.trim() || active.baseUrl;
    const model = process.env.CODE_MENTOR_MODEL?.trim() || active.model;
    const apiKey = this.resolveKeyForPreset(active);
    return {
      id: active.id,
      name: active.name,
      baseUrl,
      model,
      apiKey,
      isActive: true,
    };
  }

  /** 新增或更新模型预设 */
  savePreset(req: SaveModelPresetRequest): ModelPresetPublic {
    const cfg = this.readConfig();
    const id = req.id?.trim() || `preset-${crypto.randomBytes(4).toString('hex')}`;
    const existingIdx = cfg.presets.findIndex((p) => p.id === id);

    if (req.isActive) {
      for (const p of cfg.presets) {
        p.isActive = false;
      }
    }

    const encryptedApiKey =
      req.apiKey !== undefined && req.apiKey.trim() !== ''
        ? protectSecret(req.apiKey.trim())
        : existingIdx >= 0
          ? cfg.presets[existingIdx].encryptedApiKey
          : '';

    const updated: StoredModelPreset = {
      id,
      name: req.name.trim() || '自定义模型',
      baseUrl: req.baseUrl.trim().replace(/\/+$/, ''),
      model: req.model.trim(),
      encryptedApiKey,
      isActive: req.isActive ?? (existingIdx >= 0 ? cfg.presets[existingIdx].isActive : false),
    };

    if (existingIdx >= 0) {
      cfg.presets[existingIdx] = updated;
    } else {
      cfg.presets.push(updated);
    }

    // 保证至少有一个激活预设
    if (!cfg.presets.some((p) => p.isActive) && cfg.presets.length > 0) {
      cfg.presets[0].isActive = true;
    }

    this.writeConfig(cfg);
    if (req.apiKey !== undefined && req.apiKey.trim() !== '') {
      this.runtimeApiKeys.set(id, req.apiKey.trim());
    }

    const key = this.resolveKeyForPreset(updated);
    return {
      id: updated.id,
      name: updated.name,
      baseUrl: updated.baseUrl,
      model: updated.model,
      hasApiKey:
        Boolean(key) ||
        updated.baseUrl.includes('127.0.0.1') ||
        updated.baseUrl.includes('localhost'),
      apiKeyMask: maskApiKey(key),
      isActive: updated.isActive,
    };
  }

  /** 切换激活预设 */
  activatePreset(id: string): ModelPresetPublic | null {
    const cfg = this.readConfig();
    const target = cfg.presets.find((p) => p.id === id);
    if (!target) return null;
    for (const p of cfg.presets) {
      p.isActive = p.id === id;
    }
    this.writeConfig(cfg);
    return this.listPublicPresets().find((p) => p.id === id) || null;
  }

  /** 删除自定义预设 */
  deletePreset(id: string): boolean {
    const cfg = this.readConfig();
    if (cfg.presets.length <= 1) return false;
    const next = cfg.presets.filter((p) => p.id !== id);
    if (next.length === cfg.presets.length) return false;
    if (!next.some((p) => p.isActive)) {
      next[0].isActive = true;
    }
    this.runtimeApiKeys.delete(id);
    this.writeConfig({ presets: next });
    return true;
  }
}
