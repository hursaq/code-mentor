/** 支持的编程语言（general 表示跨语言通用底层概念） */
export type SupportedLanguage = 'c' | 'python' | 'java' | 'general';

/** 界面与 AI 讲解输出语言 */
export type UiLanguage = 'zh' | 'en';

/** 大模型接口协议类型 */
export type ModelProvider = 'openai' | 'gemini' | 'anthropic';

/** 错误捕获来源 */
export type ErrorSource = 'diagnostic' | 'compile' | 'runtime' | 'manual';

/** 编辑器来源标识 */
export type EditorKind = 'vscode' | 'vs' | 'cli' | 'web';

/** 知识图谱节点掌握状态（与界面高亮严格对应） */
export type NodeStatus = 'untouched' | 'weak' | 'reviewing' | 'mastered';

/** 微测验题型 */
export type ReviewQuestionType = 'find_bug' | 'predict_output' | 'mini_fix';

/** 上报错误进行分析的请求体 */
export interface AnalyzeErrorRequest {
  language: SupportedLanguage;
  filePath: string;
  line?: number;
  column?: number;
  errorMessage: string;
  codeContext: string;
  source: ErrorSource;
  editor: EditorKind;
  /** 界面与讲解输出语言（默认 zh） */
  uiLang?: UiLanguage;
  /** 若为 true，跳过短时去重缓存重新调用模型 */
  forceRefresh?: boolean;
}

/** 面向新手的四段式分层讲解 */
export interface NoviceExplanation {
  /** 第一层：把编译器/运行时报错翻译成新手秒懂的大白话 */
  plainTranslation: string;
  /** 第二层：底层原理拆解（附生活比喻，解释为什么计算机报错） */
  rootCause: string;
  /** 第三层：修改思路与分步引导（先不直接甩代码） */
  fixSteps: string[];
  /** 第四层（前端默认折叠）：错误原片段 */
  originalCodeSnippet: string;
  /** 第四层（前端默认折叠）：参考修复后片段 */
  fixedCodeSnippet: string;
  /** 第四层（前端默认折叠）：改动说明 */
  diffSummary: string;
  /** 一句话防踩坑口诀 */
  pitfallTip: string;
  /** 自我进化经验提醒：结合历史错题识别是否复发、升级了哪些教学角度 */
  evolutionNote?: string;
  /** 是否为复发错误（历史上已踩过同类坑） */
  isRecurrent?: boolean;
  /** 是否为无 API Key 时的本地规则兜底讲解 */
  isFallback?: boolean;
}

/** 自我进化沉淀的个人纠错经验条目 */
export interface LearningExperience {
  id: string;
  language: SupportedLanguage;
  nodeId: string | null;
  pattern: string;
  lesson: string;
  teachingStrategy: string;
  hitCount: number;
  createdAt: string;
  updatedAt: string;
}

/** 错题历史记录 */
export interface MistakeRecord {
  id: string;
  fingerprint: string;
  language: SupportedLanguage;
  filePath: string;
  line: number | null;
  errorMessage: string;
  codeContext: string;
  source: ErrorSource;
  editor: EditorKind;
  nodeIds: string[];
  explanation: NoviceExplanation;
  occurrences: number;
  createdAt: string;
  updatedAt: string;
}

/** 知识图谱节点 */
export interface KnowledgeNode {
  id: string;
  language: SupportedLanguage;
  title: string;
  summary: string;
  /** DAG 纵向层级（0 为最顶层基石概念） */
  layer: number;
  /** 同层横向排序参考值 */
  orderHint: number;
  /** 是否由 AI 根据用户个性化错误动态扩展生成 */
  isCustom: boolean;
  status: NodeStatus;
  /** 是否为当前最值得聚焦突破的薄弱发光节点 */
  isFocus: boolean;
  mistakeCount: number;
  checkPassStreak: number;
  checkFailCount: number;
  easinessFactor: number;
  intervalDays: number;
  nextReviewAt: string | null;
  lastMistakeAt: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 知识图谱有向边（fromId -> toId 表示前置依赖关系） */
export interface KnowledgeEdge {
  id: string;
  fromId: string;
  toId: string;
  relation: string;
  isCustom: boolean;
}

/** 完整图谱快照 */
export interface KnowledgeGraphSnapshot {
  nodes: KnowledgeNode[];
  edges: KnowledgeEdge[];
  focusNodeId: string | null;
  stats: {
    total: number;
    mastered: number;
    weak: number;
    reviewing: number;
    untouched: number;
    dueReviewCount: number;
  };
}

/** 节点详情（点击图谱节点时右侧/弹窗展示） */
export interface NodeDetailResponse {
  node: KnowledgeNode;
  prerequisites: KnowledgeNode[];
  dependents: KnowledgeNode[];
  mistakes: MistakeRecord[];
}

/** 复习队列单项 */
export interface ReviewQueueItem {
  node: KnowledgeNode;
  priorityScore: number;
  reason: string;
  recentMistakeCount: number;
  latestMistake?: MistakeRecord;
}

/** 微测验题目 */
export interface ReviewQuestion {
  id: string;
  nodeId: string;
  nodeTitle: string;
  language: SupportedLanguage;
  type: ReviewQuestionType;
  prompt: string;
  codeSnippet: string;
  /** find_bug / predict_output 时提供选项；mini_fix 时可为空改由用户输入代码 */
  options?: Array<{ key: string; label: string }>;
  hint: string;
  basedOnMistakeId?: string;
  createdAt: string;
}

/** 提交微测验作答 */
export interface SubmitReviewRequest {
  questionId: string;
  answer: string;
  uiLang?: UiLanguage;
}

/** 微测验判题反馈与状态变更 */
export interface SubmitReviewResult {
  questionId: string;
  nodeId: string;
  passed: boolean;
  score: number;
  feedback: string;
  expectedAnswer: string;
  previousStatus: NodeStatus;
  newStatus: NodeStatus;
  nextReviewAt: string | null;
}

/** 错题节点追问请求 */
export interface FollowUpRequest {
  nodeId?: string;
  mistakeId?: string;
  question: string;
  uiLang?: UiLanguage;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

/** 大模型预设（向前端展示时严格脱敏，绝不回传明文 Key） */
export interface ModelPresetPublic {
  id: string;
  name: string;
  provider: ModelProvider;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyMask: string;
  isActive: boolean;
}

/** 新增/更新模型预设请求 */
export interface SaveModelPresetRequest {
  id?: string;
  name: string;
  provider?: ModelProvider;
  baseUrl: string;
  model: string;
  /** 留空表示保持原有 Key 不变 */
  apiKey?: string;
  isActive?: boolean;
}

/** 编码无错复盘上报（用于确认冷却期通过、自动提升巩固状态） */
export interface CleanCompileRequest {
  language: SupportedLanguage;
  filePath: string;
  editor: EditorKind;
}
