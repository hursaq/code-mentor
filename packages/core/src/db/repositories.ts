import crypto from 'node:crypto';
import type {
  EditorKind,
  ErrorSource,
  KnowledgeEdge,
  KnowledgeNode,
  LearningExperience,
  MistakeRecord,
  NodeStatus,
  NoviceExplanation,
  ReviewQuestion,
  ReviewQuestionType,
  SupportedLanguage,
} from '@code-mentor/shared';
import type { MentorDatabase } from './database.js';

interface NodeRow {
  id: string;
  language: string;
  title: string;
  summary: string;
  layer: number;
  order_hint: number;
  is_custom: number;
  status: string;
  mistake_count: number;
  check_pass_streak: number;
  check_fail_count: number;
  easiness_factor: number;
  interval_days: number;
  next_review_at: string | null;
  last_mistake_at: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

interface EdgeRow {
  id: string;
  from_id: string;
  to_id: string;
  relation: string;
  is_custom: number;
}

interface MistakeRow {
  id: string;
  fingerprint: string;
  language: string;
  file_path: string;
  line: number | null;
  error_message: string;
  code_context: string;
  source: string;
  editor: string;
  node_ids_json: string;
  explanation_json: string;
  occurrences: number;
  created_at: string;
  updated_at: string;
}

export interface StoredReviewSession {
  id: string;
  nodeId: string;
  language: SupportedLanguage;
  type: ReviewQuestionType;
  prompt: string;
  codeSnippet: string;
  options?: Array<{ key: string; label: string }>;
  hint: string;
  expectedAnswer: string;
  explanation: string;
  basedOnMistakeId?: string;
  userAnswer: string | null;
  passed: boolean | null;
  score: number | null;
  feedback: string | null;
  createdAt: string;
  answeredAt: string | null;
}

interface ReviewRow {
  id: string;
  node_id: string;
  language: string;
  question_type: string;
  prompt: string;
  code_snippet: string;
  options_json: string | null;
  hint: string;
  expected_answer: string;
  explanation: string;
  based_on_mistake_id: string | null;
  user_answer: string | null;
  passed: number | null;
  score: number | null;
  feedback: string | null;
  created_at: string;
  answered_at: string | null;
}

function mapNodeRow(row: NodeRow, focusNodeId: string | null): KnowledgeNode {
  return {
    id: row.id,
    language: row.language as SupportedLanguage,
    title: row.title,
    summary: row.summary,
    layer: row.layer,
    orderHint: row.order_hint,
    isCustom: Boolean(row.is_custom),
    status: row.status as NodeStatus,
    isFocus: row.id === focusNodeId,
    mistakeCount: row.mistake_count,
    checkPassStreak: row.check_pass_streak,
    checkFailCount: row.check_fail_count,
    easinessFactor: row.easiness_factor,
    intervalDays: row.interval_days,
    nextReviewAt: row.next_review_at,
    lastMistakeAt: row.last_mistake_at,
    lastCheckedAt: row.last_checked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEdgeRow(row: EdgeRow): KnowledgeEdge {
  return {
    id: row.id,
    fromId: row.from_id,
    toId: row.to_id,
    relation: row.relation,
    isCustom: Boolean(row.is_custom),
  };
}

function mapMistakeRow(row: MistakeRow): MistakeRecord {
  return {
    id: row.id,
    fingerprint: row.fingerprint,
    language: row.language as SupportedLanguage,
    filePath: row.file_path,
    line: row.line,
    errorMessage: row.error_message,
    codeContext: row.code_context,
    source: row.source as ErrorSource,
    editor: row.editor as EditorKind,
    nodeIds: JSON.parse(row.node_ids_json) as string[],
    explanation: JSON.parse(row.explanation_json) as NoviceExplanation,
    occurrences: row.occurrences,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapReviewRow(row: ReviewRow): StoredReviewSession {
  return {
    id: row.id,
    nodeId: row.node_id,
    language: row.language as SupportedLanguage,
    type: row.question_type as ReviewQuestionType,
    prompt: row.prompt,
    codeSnippet: row.code_snippet,
    options: row.options_json
      ? (JSON.parse(row.options_json) as Array<{ key: string; label: string }>)
      : undefined,
    hint: row.hint,
    expectedAnswer: row.expected_answer,
    explanation: row.explanation,
    basedOnMistakeId: row.based_on_mistake_id ?? undefined,
    userAnswer: row.user_answer,
    passed: row.passed === null ? null : Boolean(row.passed),
    score: row.score,
    feedback: row.feedback,
    createdAt: row.created_at,
    answeredAt: row.answered_at,
  };
}

/** 统一数据访问层 */
export class MentorRepository {
  constructor(private readonly database: MentorDatabase) {}

  private get db() {
    return this.database.db;
  }

  /** 计算当前最应该发光聚焦的节点（优先选最近的薄弱节点，其次待巩固节点） */
  computeFocusNodeId(nodes: NodeRow[]): string | null {
    const weakNodes = nodes
      .filter((n) => n.status === 'weak')
      .sort((a, b) => {
        const tA = a.last_mistake_at ? Date.parse(a.last_mistake_at) : 0;
        const tB = b.last_mistake_at ? Date.parse(b.last_mistake_at) : 0;
        if (tB !== tA) return tB - tA;
        return b.mistake_count - a.mistake_count;
      });
    if (weakNodes.length > 0) return weakNodes[0].id;

    const reviewingNodes = nodes
      .filter((n) => n.status === 'reviewing')
      .sort((a, b) => {
        const nextA = a.next_review_at ? Date.parse(a.next_review_at) : Number.MAX_SAFE_INTEGER;
        const nextB = b.next_review_at ? Date.parse(b.next_review_at) : Number.MAX_SAFE_INTEGER;
        return nextA - nextB;
      });
    if (reviewingNodes.length > 0) return reviewingNodes[0].id;

    return null;
  }

  listNodes(language?: SupportedLanguage): KnowledgeNode[] {
    const rows = (
      language
        ? this.db
            .prepare(
              `SELECT * FROM knowledge_nodes
               WHERE language = ? OR language = 'general' OR id = 'c_memory'
               ORDER BY layer ASC, order_hint ASC, created_at ASC`,
            )
            .all(language)
        : this.db
            .prepare(
              `SELECT * FROM knowledge_nodes
               ORDER BY layer ASC, order_hint ASC, created_at ASC`,
            )
            .all()
    ) as unknown as NodeRow[];

    const focusId = this.computeFocusNodeId(rows);
    return rows.map((row) => mapNodeRow(row, focusId));
  }

  getNodeById(id: string): KnowledgeNode | null {
    const allRows = this.db
      .prepare(`SELECT * FROM knowledge_nodes`)
      .all() as unknown as NodeRow[];
    const focusId = this.computeFocusNodeId(allRows);
    const target = allRows.find((r) => r.id === id);
    return target ? mapNodeRow(target, focusId) : null;
  }

  listEdges(allowedNodeIds?: Set<string>): KnowledgeEdge[] {
    const rows = this.db
      .prepare(`SELECT * FROM knowledge_edges`)
      .all() as unknown as EdgeRow[];
    const edges = rows.map(mapEdgeRow);
    if (!allowedNodeIds) return edges;
    return edges.filter((e) => allowedNodeIds.has(e.fromId) && allowedNodeIds.has(e.toId));
  }

  upsertCustomNode(input: {
    id?: string;
    language: SupportedLanguage;
    title: string;
    summary: string;
    layer: number;
    orderHint?: number;
  }): KnowledgeNode {
    const now = new Date().toISOString();
    // 同名节点去重，防止 AI 重复造概念
    const existingByTitle = this.db
      .prepare(`SELECT * FROM knowledge_nodes WHERE LOWER(title) = LOWER(?) LIMIT 1`)
      .get(input.title.trim()) as unknown as NodeRow | undefined;

    if (existingByTitle) {
      return mapNodeRow(existingByTitle, null);
    }

    const safeId =
      input.id?.trim() ||
      `custom_${input.language}_${crypto.randomBytes(4).toString('hex')}`;

    this.db
      .prepare(
        `INSERT OR IGNORE INTO knowledge_nodes (
          id, language, title, summary, layer, order_hint, is_custom,
          status, mistake_count, check_pass_streak, check_fail_count,
          easiness_factor, interval_days, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, 'weak', 0, 0, 0, 2.5, 0, ?, ?)`,
      )
      .run(
        safeId,
        input.language,
        input.title.trim(),
        input.summary.trim() || '由 AI 根据历史错题自动扩展的知识点。',
        Math.max(0, Math.min(8, Math.round(input.layer))),
        input.orderHint ?? 1.5,
        now,
        now,
      );

    return this.getNodeById(safeId)!;
  }

  addEdgeIfValid(fromId: string, toId: string, relation = '前置依赖', isCustom = true): boolean {
    if (!fromId || !toId || fromId === toId) return false;
    const fromExists = this.db
      .prepare(`SELECT 1 FROM knowledge_nodes WHERE id = ?`)
      .get(fromId);
    const toExists = this.db
      .prepare(`SELECT 1 FROM knowledge_nodes WHERE id = ?`)
      .get(toId);
    if (!fromExists || !toExists) return false;

    const id = `edge:${fromId}->${toId}`;
    this.db
      .prepare(
        `INSERT OR IGNORE INTO knowledge_edges (id, from_id, to_id, relation, is_custom)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, fromId, toId, relation, isCustom ? 1 : 0);
    return true;
  }

  /** 标记节点因新错题转为薄弱告警态，并立即加入待复习队列 */
  recordNodeMistake(nodeId: string, timestamp = new Date().toISOString()): void {
    this.db
      .prepare(
        `UPDATE knowledge_nodes
         SET status = 'weak',
             mistake_count = mistake_count + 1,
             check_pass_streak = 0,
             interval_days = 0,
             next_review_at = ?,
             last_mistake_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(timestamp, timestamp, timestamp, nodeId);
  }

  /** 更新节点的复习与掌握状态 */
  updateNodeMastery(params: {
    nodeId: string;
    status: NodeStatus;
    checkPassStreak: number;
    checkFailCount: number;
    easinessFactor: number;
    intervalDays: number;
    nextReviewAt: string | null;
    lastCheckedAt: string;
  }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE knowledge_nodes
         SET status = ?,
             check_pass_streak = ?,
             check_fail_count = ?,
             easiness_factor = ?,
             interval_days = ?,
             next_review_at = ?,
             last_checked_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        params.status,
        params.checkPassStreak,
        params.checkFailCount,
        params.easinessFactor,
        params.intervalDays,
        params.nextReviewAt,
        params.lastCheckedAt,
        now,
        params.nodeId,
      );
  }

  /** 按指纹查找已有错题（用于防抖去重与累次统计） */
  findMistakeByFingerprint(fingerprint: string): MistakeRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM mistakes WHERE fingerprint = ? LIMIT 1`)
      .get(fingerprint) as unknown as MistakeRow | undefined;
    return row ? mapMistakeRow(row) : null;
  }

  getMistakeById(id: string): MistakeRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM mistakes WHERE id = ? LIMIT 1`)
      .get(id) as unknown as MistakeRow | undefined;
    return row ? mapMistakeRow(row) : null;
  }

  upsertMistake(input: {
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
  }): MistakeRecord {
    const now = new Date().toISOString();
    const existing = this.findMistakeByFingerprint(input.fingerprint);
    if (existing) {
      this.db
        .prepare(
          `UPDATE mistakes
           SET file_path = ?,
               line = ?,
               error_message = ?,
               code_context = ?,
               source = ?,
               editor = ?,
               node_ids_json = ?,
               explanation_json = ?,
               occurrences = occurrences + 1,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.filePath,
          input.line,
          input.errorMessage,
          input.codeContext,
          input.source,
          input.editor,
          JSON.stringify(input.nodeIds),
          JSON.stringify(input.explanation),
          now,
          existing.id,
        );
      return this.getMistakeById(existing.id)!;
    }

    const id = `mst_${crypto.randomBytes(6).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO mistakes (
          id, fingerprint, language, file_path, line, error_message,
          code_context, source, editor, node_ids_json, explanation_json,
          occurrences, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        id,
        input.fingerprint,
        input.language,
        input.filePath,
        input.line,
        input.errorMessage,
        input.codeContext,
        input.source,
        input.editor,
        JSON.stringify(input.nodeIds),
        JSON.stringify(input.explanation),
        now,
        now,
      );
    return this.getMistakeById(id)!;
  }

  listMistakes(limit = 50, language?: SupportedLanguage): MistakeRecord[] {
    const rows = (
      language
        ? this.db
            .prepare(
              `SELECT * FROM mistakes WHERE language = ? ORDER BY updated_at DESC LIMIT ?`,
            )
            .all(language, limit)
        : this.db
            .prepare(`SELECT * FROM mistakes ORDER BY updated_at DESC LIMIT ?`)
            .all(limit)
    ) as unknown as MistakeRow[];
    return rows.map(mapMistakeRow);
  }

  listMistakesByNodeId(nodeId: string, limit = 20): MistakeRecord[] {
    // 使用安全参数匹配 JSON 数组中的 nodeId
    const all = this.listMistakes(200);
    return all.filter((m) => m.nodeIds.includes(nodeId)).slice(0, limit);
  }

  saveReviewSession(session: {
    nodeId: string;
    language: SupportedLanguage;
    type: ReviewQuestionType;
    prompt: string;
    codeSnippet: string;
    options?: Array<{ key: string; label: string }>;
    hint: string;
    expectedAnswer: string;
    explanation: string;
    basedOnMistakeId?: string;
  }): StoredReviewSession {
    const id = `rev_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO review_sessions (
          id, node_id, language, question_type, prompt, code_snippet,
          options_json, hint, expected_answer, explanation, based_on_mistake_id,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        session.nodeId,
        session.language,
        session.type,
        session.prompt,
        session.codeSnippet,
        session.options ? JSON.stringify(session.options) : null,
        session.hint,
        session.expectedAnswer,
        session.explanation,
        session.basedOnMistakeId ?? null,
        now,
      );

    return this.getReviewSessionById(id)!;
  }

  getReviewSessionById(id: string): StoredReviewSession | null {
    const row = this.db
      .prepare(`SELECT * FROM review_sessions WHERE id = ? LIMIT 1`)
      .get(id) as unknown as ReviewRow | undefined;
    return row ? mapReviewRow(row) : null;
  }

  /** 查询某节点最近已出过的微测验题目（用于防重复与题型轮换） */
  listRecentReviewSessions(nodeId: string, limit = 8): StoredReviewSession[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM review_sessions
         WHERE node_id = ?
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(nodeId, limit) as unknown as ReviewRow[];
    return rows.map(mapReviewRow);
  }

  /** 查询全局最近一次出题记录（用于“换一题”时避开刚考过的节点进行图谱联想轮换） */
  getLatestReviewSession(): StoredReviewSession | null {
    const row = this.db
      .prepare(`SELECT * FROM review_sessions ORDER BY created_at DESC LIMIT 1`)
      .get() as unknown as ReviewRow | undefined;
    return row ? mapReviewRow(row) : null;
  }

  completeReviewSession(params: {
    id: string;
    userAnswer: string;
    passed: boolean;
    score: number;
    feedback: string;
  }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE review_sessions
         SET user_answer = ?,
             passed = ?,
             score = ?,
             feedback = ?,
             answered_at = ?
         WHERE id = ?`,
      )
      .run(
        params.userAnswer,
        params.passed ? 1 : 0,
        params.score,
        params.feedback,
        now,
        params.id,
      );
  }

  /** 将内部测验记录转为发给前端的公开题目（隐藏 expectedAnswer 防泄题） */
  toPublicReviewQuestion(session: StoredReviewSession, nodeTitle: string): ReviewQuestion {
    return {
      id: session.id,
      nodeId: session.nodeId,
      nodeTitle,
      language: session.language,
      type: session.type,
      prompt: session.prompt,
      codeSnippet: session.codeSnippet,
      options: session.options,
      hint: session.hint,
      basedOnMistakeId: session.basedOnMistakeId,
      createdAt: session.createdAt,
    };
  }

  /** 记录一次无错编译/运行，并自动检查对应语言下处于 reviewing 状态的节点是否可晋升掌握 */
  recordCleanCompile(language: SupportedLanguage, filePath: string, editor: EditorKind): string[] {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO clean_compiles (language, file_path, editor, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(language, filePath, editor, now);

    // 处于 reviewing 且已至少通过 1 次微测验的同语言节点，连续无错编译后自动晋升为 mastered
    const candidates = this.db
      .prepare(
        `SELECT * FROM knowledge_nodes
         WHERE (language = ? OR language = 'general')
           AND status = 'reviewing'
           AND check_pass_streak >= 1`,
      )
      .all(language) as unknown as NodeRow[];

    const promotedIds: string[] = [];
    for (const row of candidates) {
      this.db
        .prepare(
          `UPDATE knowledge_nodes
           SET status = 'mastered',
               updated_at = ?
           WHERE id = ?`,
        )
        .run(now, row.id);
      promotedIds.push(row.id);
    }
    return promotedIds;
  }

  /** 导出完整学习记忆（JSON 备份） */
  exportBackupJson(): {
    exportedAt: string;
    version: string;
    nodes: KnowledgeNode[];
    edges: KnowledgeEdge[];
    mistakes: MistakeRecord[];
    experiences: LearningExperience[];
  } {
    return {
      exportedAt: new Date().toISOString(),
      version: '0.1.0',
      nodes: this.listNodes(),
      edges: this.listEdges(),
      mistakes: this.listMistakes(1000),
      experiences: this.listExperiences(200),
    };
  }

  /** 自我进化：写入或强化一条个人纠错经验（同类 nodeId+pattern 命中时累加权重并升级策略） */
  upsertExperience(input: {
    language: SupportedLanguage;
    nodeId: string | null;
    pattern: string;
    lesson: string;
    teachingStrategy: string;
  }): LearningExperience {
    const now = new Date().toISOString();
    const patternNorm = input.pattern.trim().slice(0, 120);
    const existing = this.db
      .prepare(
        `SELECT * FROM learning_experiences
         WHERE language = ? AND (
           (node_id IS NOT NULL AND node_id = ?) OR LOWER(pattern) = LOWER(?)
         )
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(input.language, input.nodeId, patternNorm) as
      | {
          id: string;
          language: string;
          node_id: string | null;
          pattern: string;
          lesson: string;
          teaching_strategy: string;
          hit_count: number;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (existing) {
      this.db
        .prepare(
          `UPDATE learning_experiences
           SET pattern = ?,
               lesson = ?,
               teaching_strategy = ?,
               hit_count = hit_count + 1,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          patternNorm || existing.pattern,
          input.lesson.trim() || existing.lesson,
          input.teachingStrategy.trim() || existing.teaching_strategy,
          now,
          existing.id,
        );
      return {
        id: existing.id,
        language: existing.language as SupportedLanguage,
        nodeId: existing.node_id,
        pattern: patternNorm || existing.pattern,
        lesson: input.lesson.trim() || existing.lesson,
        teachingStrategy: input.teachingStrategy.trim() || existing.teaching_strategy,
        hitCount: existing.hit_count + 1,
        createdAt: existing.created_at,
        updatedAt: now,
      };
    }

    const id = `exp_${crypto.randomBytes(6).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO learning_experiences (
          id, language, node_id, pattern, lesson, teaching_strategy, hit_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        id,
        input.language,
        input.nodeId,
        patternNorm || '通用易错模式',
        input.lesson.trim(),
        input.teachingStrategy.trim(),
        now,
        now,
      );

    return {
      id,
      language: input.language,
      nodeId: input.nodeId,
      pattern: patternNorm || '通用易错模式',
      lesson: input.lesson.trim(),
      teachingStrategy: input.teachingStrategy.trim(),
      hitCount: 1,
      createdAt: now,
      updatedAt: now,
    };
  }

  /** 列出个人沉淀的纠错经验（按命中频次与更新时间排序） */
  listExperiences(limit = 30, language?: SupportedLanguage): LearningExperience[] {
    const rows = (
      language
        ? this.db
            .prepare(
              `SELECT * FROM learning_experiences
               WHERE language = ? OR language = 'general'
               ORDER BY hit_count DESC, updated_at DESC LIMIT ?`,
            )
            .all(language, limit)
        : this.db
            .prepare(
              `SELECT * FROM learning_experiences
               ORDER BY hit_count DESC, updated_at DESC LIMIT ?`,
            )
            .all(limit)
    ) as Array<{
      id: string;
      language: string;
      node_id: string | null;
      pattern: string;
      lesson: string;
      teaching_strategy: string;
      hit_count: number;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      language: r.language as SupportedLanguage,
      nodeId: r.node_id,
      pattern: r.pattern,
      lesson: r.lesson,
      teachingStrategy: r.teaching_strategy,
      hitCount: r.hit_count,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  /** 为下一次纠错检索最相关的历史相似错题（用于自我进化上下文注入） */
  findRelevantPastMistakes(
    language: SupportedLanguage,
    errorMessage: string,
    limit = 4,
  ): MistakeRecord[] {
    const candidates = this.listMistakes(60, language);
    if (candidates.length === 0) return [];
    const tokens = errorMessage
      .toLowerCase()
      .split(/[^a-z0-9_\u4e00-\u9fa5]+/)
      .filter((t) => t.length >= 2);
    const tokenSet = new Set(tokens);

    const scored = candidates.map((m) => {
      const mText = `${m.errorMessage} ${m.explanation.pitfallTip}`.toLowerCase();
      let overlap = 0;
      for (const tok of tokenSet) {
        if (mText.includes(tok)) overlap += 3;
      }
      // 出现次数越多的老毛病权重越高
      const score = overlap + Math.min(10, m.occurrences * 2);
      return { mistake: m, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored
      .filter((s) => s.score > 0)
      .slice(0, limit)
      .map((s) => s.mistake);
  }

  /** 导出可读 Markdown 易错点复习手册 */
  exportMarkdownNotes(): string {
    const nodes = this.listNodes();
    const mistakes = this.listMistakes(500);
    const lines: string[] = [
      '# CodeMentor 个人易错知识点与复习手册',
      '',
      `> 导出时间：${new Date().toLocaleString('zh-CN')}`,
      '',
      '## 一、知识点掌握概览',
      '',
      '| 知识点 | 语言 | 状态 | 累计出错 | 连续通过测验 |',
      '| :--- | :--- | :--- | ---: | ---: |',
    ];

    const statusText: Record<NodeStatus, string> = {
      untouched: '未触及',
      weak: '薄弱告警',
      reviewing: '巩固中',
      mastered: '已掌握',
    };

    for (const node of nodes) {
      if (node.mistakeCount === 0 && node.status === 'untouched') continue;
      lines.push(
        `| ${node.title} | ${node.language} | ${statusText[node.status]} | ${node.mistakeCount} | ${node.checkPassStreak} |`,
      );
    }

    lines.push('', '## 二、高频错题与新手讲解记录', '');
    for (const m of mistakes) {
      lines.push(`### [${m.language.toUpperCase()}] ${m.errorMessage.slice(0, 80)}`);
      lines.push(`- 文件：\`${m.filePath}${m.line ? `:${m.line}` : ''}\`（出现 ${m.occurrences} 次）`);
      lines.push(`- **人话翻译**：${m.explanation.plainTranslation}`);
      lines.push(`- **底层原因**：${m.explanation.rootCause}`);
      lines.push(`- **避坑口诀**：${m.explanation.pitfallTip}`);
      lines.push('');
    }

    return lines.join('\n');
  }
}
