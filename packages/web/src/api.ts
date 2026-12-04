import {
  MENTOR_TOKEN_HEADER,
  type AnalyzeErrorRequest,
  type FollowUpRequest,
  type HealthResponse,
  type KnowledgeGraphSnapshot,
  type LearningExperience,
  type MentorSSEEvent,
  type MistakeRecord,
  type ModelPresetPublic,
  type NodeDetailResponse,
  type ReviewQuestion,
  type ReviewQuestionType,
  type ReviewQueueItem,
  type SaveModelPresetRequest,
  type SubmitReviewResult,
  type SupportedLanguage,
  type UiLanguage,
} from '@code-mentor/shared';
import { getUiLang } from './i18n.js';

interface MentorBootConfig {
  apiBase: string;
  token: string;
}

declare global {
  interface Window {
    __MENTOR_BOOT__?: MentorBootConfig;
  }
}

function getBootConfig(): MentorBootConfig {
  if (window.__MENTOR_BOOT__) {
    return window.__MENTOR_BOOT__;
  }
  const params = new URLSearchParams(window.location.search);
  return {
    apiBase: params.get('apiBase') || '',
    token: params.get('token') || '',
  };
}

export class MentorApiClient {
  private readonly cfg: MentorBootConfig;

  constructor() {
    this.cfg = getBootConfig();
  }

  private buildUrl(pathname: string): string {
    return `${this.cfg.apiBase}${pathname}`;
  }

  private async request<T>(pathname: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    };
    if (this.cfg.token) {
      headers[MENTOR_TOKEN_HEADER] = this.cfg.token;
    }

    const res = await fetch(this.buildUrl(pathname), {
      ...init,
      headers,
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  getExportUrl(kind: 'json' | 'markdown'): string {
    const tokenQ = this.cfg.token ? `?token=${encodeURIComponent(this.cfg.token)}` : '';
    return this.buildUrl(`/api/export/${kind}${tokenQ}`);
  }

  connectEvents(
    onEvent: (event: MentorSSEEvent) => void,
    onStateChange: (online: boolean) => void,
  ): () => void {
    const tokenQ = this.cfg.token ? `?token=${encodeURIComponent(this.cfg.token)}` : '';
    const es = new EventSource(this.buildUrl(`/api/events${tokenQ}`));
    es.onopen = () => onStateChange(true);
    es.onerror = () => onStateChange(false);
    es.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as MentorSSEEvent;
        onEvent(parsed);
      } catch {
        // 忽略非法推送帧
      }
    };
    return () => es.close();
  }

  getHealth(): Promise<HealthResponse> {
    return this.request<HealthResponse>('/api/health');
  }

  getGraph(language?: SupportedLanguage): Promise<KnowledgeGraphSnapshot> {
    const q = language ? `?language=${encodeURIComponent(language)}` : '';
    return this.request<KnowledgeGraphSnapshot>(`/api/graph${q}`);
  }

  getNodeDetail(nodeId: string): Promise<NodeDetailResponse> {
    return this.request<NodeDetailResponse>(`/api/graph/nodes/${encodeURIComponent(nodeId)}`);
  }

  listMistakes(language?: SupportedLanguage): Promise<{ mistakes: MistakeRecord[] }> {
    const q = language ? `?language=${encodeURIComponent(language)}` : '';
    return this.request<{ mistakes: MistakeRecord[] }>(`/api/mistakes${q}`);
  }

  listExperiences(language?: SupportedLanguage): Promise<{ experiences: LearningExperience[] }> {
    const q = language ? `?language=${encodeURIComponent(language)}` : '';
    return this.request<{ experiences: LearningExperience[] }>(`/api/experiences${q}`);
  }

  analyzeError(req: AnalyzeErrorRequest): Promise<{
    mistake: MistakeRecord;
    graph: KnowledgeGraphSnapshot;
    cached: boolean;
  }> {
    return this.request('/api/errors/analyze', {
      method: 'POST',
      body: JSON.stringify({ ...req, uiLang: req.uiLang || getUiLang() }),
    });
  }

  followUp(req: FollowUpRequest): Promise<{ answer: string; isFallback: boolean }> {
    return this.request('/api/followup', {
      method: 'POST',
      body: JSON.stringify({ ...req, uiLang: req.uiLang || getUiLang() }),
    });
  }

  getReviewQueue(language?: SupportedLanguage): Promise<{ queue: ReviewQueueItem[] }> {
    const q = language ? `?language=${encodeURIComponent(language)}` : '';
    return this.request<{ queue: ReviewQueueItem[] }>(`/api/review/queue${q}`);
  }

  generateReviewQuestion(body: {
    nodeId?: string;
    language?: SupportedLanguage;
    preferredType?: ReviewQuestionType;
    uiLang?: UiLanguage;
  }): Promise<{ question: ReviewQuestion }> {
    return this.request('/api/review/generate', {
      method: 'POST',
      body: JSON.stringify({ ...body, uiLang: body.uiLang || getUiLang() }),
    });
  }

  submitReviewAnswer(
    questionId: string,
    answer: string,
  ): Promise<{
    result: SubmitReviewResult;
    graph: KnowledgeGraphSnapshot;
    queue: ReviewQueueItem[];
  }> {
    return this.request('/api/review/submit', {
      method: 'POST',
      body: JSON.stringify({ questionId, answer, uiLang: getUiLang() }),
    });
  }

  listModels(): Promise<{ presets: ModelPresetPublic[] }> {
    return this.request('/api/models');
  }

  saveModel(req: SaveModelPresetRequest): Promise<{
    preset: ModelPresetPublic;
    presets: ModelPresetPublic[];
  }> {
    return this.request('/api/models', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  }

  activateModel(id: string): Promise<{ presets: ModelPresetPublic[] }> {
    return this.request(`/api/models/${encodeURIComponent(id)}/activate`, {
      method: 'POST',
    });
  }

  deleteModel(id: string): Promise<{ presets: ModelPresetPublic[] }> {
    return this.request(`/api/models/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  testActiveModel(): Promise<{ ok: boolean; message: string }> {
    return this.request('/api/models/test', {
      method: 'POST',
    });
  }
}
