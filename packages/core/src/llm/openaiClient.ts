import type { ResolvedModelPreset } from '../config/secretStore.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionOptions {
  temperature?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}

/** 从模型输出中稳健提取 JSON（兼容 ```json 代码块包裹或前后附加说明） */
export function extractJsonPayload<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as T;
    }
    throw new Error('模型返回内容不是合法 JSON 格式');
  }
}

/**
 * 多协议统一大模型客户端：
 * - openai：OpenAI 兼容协议（DeepSeek / OpenAI GPT / 通义千问 Qwen / Kimi / Ollama 等）
 * - gemini：Google Gemini 原生 generateContent 协议（通过 x-goog-api-key 请求头安全传 Key）
 * - anthropic：Anthropic Claude 原生 /v1/messages 协议（通过 x-api-key + anthropic-version）
 */
export class OpenAICompatClient {
  /** 判断当前预设是否具备发起调用的基本条件 */
  canCall(preset: ResolvedModelPreset | null): preset is ResolvedModelPreset {
    if (!preset || !preset.baseUrl || !preset.model) return false;
    const isLocal =
      preset.baseUrl.includes('127.0.0.1') || preset.baseUrl.includes('localhost');
    return isLocal || Boolean(preset.apiKey);
  }

  async chat(
    preset: ResolvedModelPreset,
    messages: ChatMessage[],
    options: ChatCompletionOptions = {},
  ): Promise<string> {
    if (preset.provider === 'gemini') {
      return this.chatGemini(preset, messages, options);
    }
    if (preset.provider === 'anthropic') {
      return this.chatAnthropic(preset, messages, options);
    }
    return this.chatOpenAI(preset, messages, options);
  }

  private async chatOpenAI(
    preset: ResolvedModelPreset,
    messages: ChatMessage[],
    options: ChatCompletionOptions,
  ): Promise<string> {
    const endpoint = `${preset.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 45_000);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (preset.apiKey) {
        headers.Authorization = `Bearer ${preset.apiKey}`;
      }

      const body: Record<string, unknown> = {
        model: preset.model,
        messages,
        temperature: options.temperature ?? 0.3,
      };
      if (options.jsonMode) {
        body.response_format = { type: 'json_object' };
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        if (options.jsonMode && response.status === 400 && /response_format/i.test(errBody)) {
          return await this.chatOpenAI(preset, messages, { ...options, jsonMode: false });
        }
        throw new Error(`模型接口请求失败 (HTTP ${response.status}): ${errBody.slice(0, 240)}`);
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error('模型响应缺少有效文本内容');
      }
      return content;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async chatGemini(
    preset: ResolvedModelPreset,
    messages: ChatMessage[],
    options: ChatCompletionOptions,
  ): Promise<string> {
    const cleanBase = preset.baseUrl.replace(/\/+$/, '');
    const modelId = preset.model.replace(/^models\//, '');
    const endpoint = `${cleanBase}/models/${encodeURIComponent(modelId)}:generateContent`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 45_000);

    try {
      const systemTexts = messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content.trim())
        .filter(Boolean);
      const contents = messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        }));

      const generationConfig: Record<string, unknown> = {
        temperature: options.temperature ?? 0.3,
      };
      if (options.jsonMode) {
        generationConfig.responseMimeType = 'application/json';
      }

      const body: Record<string, unknown> = {
        contents: contents.length > 0 ? contents : [{ role: 'user', parts: [{ text: 'ping' }] }],
        generationConfig,
      };
      if (systemTexts.length > 0) {
        body.systemInstruction = {
          parts: [{ text: systemTexts.join('\n\n') }],
        };
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      // 通过请求头而非 URL 参数传 Key，严防 Key 落入代理日志
      if (preset.apiKey) {
        headers['x-goog-api-key'] = preset.apiKey;
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw new Error(`Gemini 接口请求失败 (HTTP ${response.status}): ${errBody.slice(0, 240)}`);
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const parts = data.candidates?.[0]?.content?.parts || [];
      const text = parts.map((p) => p.text || '').join('').trim();
      if (!text) {
        throw new Error('Gemini 响应缺少有效文本内容');
      }
      return text;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async chatAnthropic(
    preset: ResolvedModelPreset,
    messages: ChatMessage[],
    options: ChatCompletionOptions,
  ): Promise<string> {
    const cleanBase = preset.baseUrl.replace(/\/+$/, '');
    const endpoint = cleanBase.endsWith('/messages') ? cleanBase : `${cleanBase}/messages`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 45_000);

    try {
      const systemTexts = messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content.trim())
        .filter(Boolean);

      // Anthropic 要求非 system 消息首条为 user，且相邻角色交替
      const turns: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      for (const m of messages) {
        if (m.role === 'system') continue;
        const role = m.role === 'assistant' ? 'assistant' : 'user';
        const last = turns[turns.length - 1];
        if (last && last.role === role) {
          last.content += `\n\n${m.content}`;
        } else {
          turns.push({ role, content: m.content });
        }
      }
      if (turns.length === 0 || turns[0].role !== 'user') {
        turns.unshift({ role: 'user', content: 'Please proceed.' });
      }

      const body: Record<string, unknown> = {
        model: preset.model,
        max_tokens: 2048,
        temperature: options.temperature ?? 0.3,
        messages: turns,
      };
      if (systemTexts.length > 0) {
        body.system = systemTexts.join('\n\n');
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      };
      if (preset.apiKey) {
        headers['x-api-key'] = preset.apiKey;
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw new Error(`Claude 接口请求失败 (HTTP ${response.status}): ${errBody.slice(0, 240)}`);
      }

      const data = (await response.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = (data.content || [])
        .filter((b) => b.type === 'text' && b.text)
        .map((b) => b.text)
        .join('')
        .trim();
      if (!text) {
        throw new Error('Claude 响应缺少有效文本内容');
      }
      return text;
    } finally {
      clearTimeout(timeout);
    }
  }

  /** 连通性自检（发极简请求确认协议、URL、模型名与 API Key 可用） */
  async testConnection(preset: ResolvedModelPreset): Promise<{ ok: boolean; message: string }> {
    if (!this.canCall(preset)) {
      return { ok: false, message: '未填写 API Key 或模型地址不完整 / Missing API Key or Base URL' };
    }
    try {
      const reply = await this.chat(
        preset,
        [
          { role: 'system', content: 'You are a connectivity probe. Reply with OK only.' },
          { role: 'user', content: 'ping' },
        ],
        { temperature: 0, timeoutMs: 15_000 },
      );
      return { ok: true, message: `OK (${preset.provider}): ${reply.trim().slice(0, 60)}` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, message: msg };
    }
  }
}
