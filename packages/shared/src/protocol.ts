import type {
  KnowledgeGraphSnapshot,
  MistakeRecord,
  ReviewQueueItem,
} from './types.js';

/** 默认本地引擎地址与端口 */
export const DEFAULT_CORE_HOST = '127.0.0.1';
export const DEFAULT_CORE_PORT = 4789;

/** 本地安全鉴权请求头名称 */
export const MENTOR_TOKEN_HEADER = 'x-mentor-token';

/** SSE 实时推送事件联合类型 */
export type MentorSSEEvent =
  | {
      type: 'connected';
      timestamp: string;
      message: string;
    }
  | {
      type: 'mistake_analyzed';
      timestamp: string;
      mistake: MistakeRecord;
      graph: KnowledgeGraphSnapshot;
    }
  | {
      type: 'graph_updated';
      timestamp: string;
      graph: KnowledgeGraphSnapshot;
    }
  | {
      type: 'review_updated';
      timestamp: string;
      queue: ReviewQueueItem[];
      graph: KnowledgeGraphSnapshot;
    }
  | {
      type: 'notice';
      timestamp: string;
      level: 'info' | 'warning' | 'error';
      message: string;
    };

/** 服务健康检查响应 */
export interface HealthResponse {
  ok: boolean;
  version: string;
  dbPath: string;
  hasActiveModel: boolean;
  activeModelName: string | null;
}
