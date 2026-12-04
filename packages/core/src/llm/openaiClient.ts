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

/** 统一 OpenAI 兼容协议客户端（适配 DeepSeek / OpenAI GPT / 硅基流动 / 本地 Ollama 等） */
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
        // 若接口不支持 response_format=json_object，自动降级重试一次不带该字段
        if (options.jsonMode && response.status === 400 && /response_format/i.test(errBody)) {
          return await this.chat(preset, messages, { ...options, jsonMode: false });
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

  /** 连通性自检（发极简请求确认 URL、模型名与 API Key 可用） */
  async testConnection(preset: ResolvedModelPreset): Promise<{ ok: boolean; message: string }> {
    if (!this.canCall(preset)) {
      return { ok: false, message: '未填写 API Key 或模型地址不完整' };
    }
    try {
      const reply = await this.chat(
        preset,
        [
          { role: 'system', content: '你是一个连通性测试助手，只需简短回复 OK。' },
          { role: 'user', content: 'ping' },
        ],
        { temperature: 0, timeoutMs: 15_000 },
      );
      return { ok: true, message: `连接成功，模型回复：${reply.trim().slice(0, 60)}` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, message: msg };
    }
  }
}
