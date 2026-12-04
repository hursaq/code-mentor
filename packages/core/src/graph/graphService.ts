import type {
  AnalyzeErrorRequest,
  KnowledgeGraphSnapshot,
  MistakeRecord,
  NodeDetailResponse,
  NoviceExplanation,
  SupportedLanguage,
  UiLanguage,
} from '@code-mentor/shared';
import {
  buildFallbackExplanation,
  matchFallbackNodes,
  parseCompilerOrRuntimeError,
} from '../analyzers/errorParser.js';
import type { SecretStore } from '../config/secretStore.js';
import type { MentorRepository } from '../db/repositories.js';
import {
  extractJsonPayload,
  type OpenAICompatClient,
} from '../llm/openaiClient.js';
import {
  buildErrorAnalysisMessages,
  buildFollowUpMessages,
  type LLMErrorAnalysisResult,
} from '../llm/prompts.js';

/** 知识图谱与错题分析编排服务 */
export class GraphService {
  /** 同指纹短时防抖窗口（毫秒），防止保存多次重复消耗 Token */
  private readonly dedupeWindowMs = 60_000;

  constructor(
    private readonly repo: MentorRepository,
    private readonly secretStore: SecretStore,
    private readonly llmClient: OpenAICompatClient,
  ) {}

  /** 获取完整知识图谱快照（可按语言过滤） */
  getGraphSnapshot(language?: SupportedLanguage): KnowledgeGraphSnapshot {
    const nodes = this.repo.listNodes(language);
    const idSet = new Set(nodes.map((n) => n.id));
    const edges = this.repo.listEdges(idSet);
    const focusNode = nodes.find((n) => n.isFocus) || null;
    const now = Date.now();

    let mastered = 0;
    let weak = 0;
    let reviewing = 0;
    let untouched = 0;
    let dueReviewCount = 0;

    for (const node of nodes) {
      if (node.status === 'mastered') mastered++;
      else if (node.status === 'weak') weak++;
      else if (node.status === 'reviewing') reviewing++;
      else untouched++;

      if (
        node.status === 'weak' ||
        (node.status === 'reviewing' &&
          (!node.nextReviewAt || Date.parse(node.nextReviewAt) <= now))
      ) {
        dueReviewCount++;
      }
    }

    return {
      nodes,
      edges,
      focusNodeId: focusNode?.id ?? null,
      stats: {
        total: nodes.length,
        mastered,
        weak,
        reviewing,
        untouched,
        dueReviewCount,
      },
    };
  }

  /** 获取单个图谱节点详情（含前置概念、后续概念与关联历史错题） */
  getNodeDetail(nodeId: string): NodeDetailResponse | null {
    const node = this.repo.getNodeById(nodeId);
    if (!node) return null;

    const allNodes = this.repo.listNodes();
    const nodeMap = new Map(allNodes.map((n) => [n.id, n]));
    const edges = this.repo.listEdges();

    const prerequisites = edges
      .filter((e) => e.toId === nodeId)
      .map((e) => nodeMap.get(e.fromId))
      .filter((n): n is NonNullable<typeof n> => Boolean(n));

    const dependents = edges
      .filter((e) => e.fromId === nodeId)
      .map((e) => nodeMap.get(e.toId))
      .filter((n): n is NonNullable<typeof n> => Boolean(n));

    const mistakes = this.repo.listMistakesByNodeId(nodeId, 20);
    return { node, prerequisites, dependents, mistakes };
  }

  /** 核心入口：分析一次编程错误，生成四段式新手讲解，并动态更新知识图谱与记忆库 */
  async analyzeMistake(req: AnalyzeErrorRequest): Promise<{
    mistake: MistakeRecord;
    graph: KnowledgeGraphSnapshot;
    cached: boolean;
  }> {
    const parsed = parseCompilerOrRuntimeError({
      language: req.language,
      filePath: req.filePath,
      errorMessage: req.errorMessage,
      line: req.line,
      column: req.column,
    });

    // 检查短时防抖缓存（非强制刷新且上次讲解不是降级兜底时直接复用，省 Token）
    if (!req.forceRefresh) {
      const existing = this.repo.findMistakeByFingerprint(parsed.fingerprint);
      if (
        existing &&
        !existing.explanation.isFallback &&
        Date.now() - Date.parse(existing.updatedAt) < this.dedupeWindowMs
      ) {
        const updated = this.repo.upsertMistake({
          fingerprint: parsed.fingerprint,
          language: parsed.language,
          filePath: req.filePath,
          line: parsed.line,
          errorMessage: parsed.normalizedMessage,
          codeContext: req.codeContext,
          source: req.source,
          editor: req.editor,
          nodeIds: existing.nodeIds,
          explanation: existing.explanation,
        });
        for (const nid of updated.nodeIds) {
          this.repo.recordNodeMistake(nid);
        }
        return {
          mistake: updated,
          graph: this.getGraphSnapshot(),
          cached: true,
        };
      }
    }

    const existingNodes = this.repo.listNodes(parsed.language);
    const pastExperiences = this.repo.listExperiences(8, parsed.language);
    const similarMistakes = this.repo.findRelevantPastMistakes(
      parsed.language,
      parsed.normalizedMessage,
      4,
    );
    const activePreset = this.secretStore.getActivePreset();

    let matchedNodeIds: string[] = [];
    let explanation: NoviceExplanation;
    let evolvedPattern = parsed.errorType;
    let evolvedLesson = '';
    let evolvedStrategy = '';

    if (this.llmClient.canCall(activePreset)) {
      try {
        const messages = buildErrorAnalysisMessages({
          language: parsed.language,
          filePath: req.filePath,
          line: parsed.line,
          errorMessage: req.errorMessage,
          codeContext: req.codeContext,
          existingNodes,
          pastExperiences,
          similarMistakes,
          uiLang: req.uiLang,
        });
        const raw = await this.llmClient.chat(activePreset, messages, {
          jsonMode: true,
          temperature: 0.25,
        });
        const ai = extractJsonPayload<LLMErrorAnalysisResult>(raw);

        const validNodeIdSet = new Set(this.repo.listNodes().map((n) => n.id));
        matchedNodeIds = (ai.matchedNodeIds || []).filter((id) => validNodeIdSet.has(id));

        // 处理 AI 动态扩展的新知识点节点与有向依赖边
        if (Array.isArray(ai.newNodes) && ai.newNodes.length > 0) {
          for (const candidate of ai.newNodes.slice(0, 1)) {
            if (!candidate?.title?.trim()) continue;
            const parentNode = validNodeIdSet.has(candidate.parentNodeId)
              ? this.repo.getNodeById(candidate.parentNodeId)
              : null;
            const created = this.repo.upsertCustomNode({
              id: candidate.id,
              language: parsed.language,
              title: candidate.title,
              summary: candidate.summary || candidate.title,
              layer: parentNode ? parentNode.layer + 1 : candidate.layer ?? 3,
              orderHint: parentNode ? parentNode.orderHint + 0.5 : 1.5,
            });
            if (parentNode) {
              this.repo.addEdgeIfValid(
                parentNode.id,
                created.id,
                candidate.relation || '扩展衍生',
                true,
              );
            }
            if (!matchedNodeIds.includes(created.id)) {
              matchedNodeIds.push(created.id);
            }
          }
        }

        if (matchedNodeIds.length === 0) {
          matchedNodeIds = matchFallbackNodes(parsed.language, req.errorMessage);
        }

        const recurrentDetected =
          Boolean(ai.isRecurrent) ||
          similarMistakes.some((m) => m.nodeIds.some((id) => matchedNodeIds.includes(id)));

        explanation = {
          plainTranslation:
            ai.plainTranslation?.trim() || `这里出现了报错：${parsed.normalizedMessage}`,
          rootCause: ai.rootCause?.trim() || '请检查该行代码与关联基础概念。',
          fixSteps:
            Array.isArray(ai.fixSteps) && ai.fixSteps.length > 0
              ? ai.fixSteps.map((s) => String(s).trim()).filter(Boolean)
              : ['对照报错行检查语法与变量类型后重试。'],
          originalCodeSnippet: ai.originalCodeSnippet || req.codeContext.slice(0, 600),
          fixedCodeSnippet: ai.fixedCodeSnippet || '',
          diffSummary: ai.diffSummary || '展开参考代码对比关键修改点。',
          pitfallTip: ai.pitfallTip || '每次报错都是加深底层理解的好机会。',
          isRecurrent: recurrentDetected,
          evolutionNote:
            ai.evolutionNote?.trim() ||
            (recurrentDetected
              ? '检测到这与你之前的错题属于同类薄弱环节，已升级讲解角度并强化经验权重。'
              : '已将本次错误规律沉淀进你的个人经验库，下一次遇到同类报错将自动提前联动提醒。'),
          isFallback: false,
        };

        evolvedPattern = ai.evolvedExperience?.pattern?.trim() || parsed.errorType;
        evolvedLesson = ai.evolvedExperience?.lesson?.trim() || explanation.pitfallTip;
        evolvedStrategy =
          ai.evolvedExperience?.teachingStrategy?.trim() ||
          '下次若再次复发，改用逐步追踪变量值与内存图示的方式拆解。';
      } catch (err) {
        const reason = err instanceof Error ? err.message : '模型调用异常';
        matchedNodeIds = matchFallbackNodes(parsed.language, req.errorMessage);
        const titles = matchedNodeIds
          .map((id) => this.repo.getNodeById(id)?.title)
          .filter((t): t is string => Boolean(t));
        explanation = buildFallbackExplanation({
          language: parsed.language,
          errorMessage: parsed.normalizedMessage,
          codeContext: req.codeContext,
          line: parsed.line,
          matchedNodeTitles: titles,
          reason,
          uiLang: req.uiLang,
        });
      }
    } else {
      matchedNodeIds = matchFallbackNodes(parsed.language, req.errorMessage);
      const titles = matchedNodeIds
        .map((id) => this.repo.getNodeById(id)?.title)
        .filter((t): t is string => Boolean(t));
      explanation = buildFallbackExplanation({
        language: parsed.language,
        errorMessage: parsed.normalizedMessage,
        codeContext: req.codeContext,
        line: parsed.line,
        matchedNodeTitles: titles,
        reason: req.uiLang === 'en' ? 'No API Key configured yet' : '尚未配置大模型 API Key',
        uiLang: req.uiLang,
      });
    }

    // 兜底模式下同样运行自我进化复发识别与经验提示
    if (explanation.isFallback) {
      const priorExp = pastExperiences.find(
        (e) => e.nodeId && matchedNodeIds.includes(e.nodeId),
      );
      if (priorExp) {
        explanation.isRecurrent = true;
        explanation.evolutionNote = `老毛病复发提醒（第 ${priorExp.hitCount + 1} 次命中同类经验）：上次沉淀的防坑经验是「${priorExp.lesson}」。建议先按步骤自查后再展开修复对比。`;
      } else {
        explanation.isRecurrent = false;
        explanation.evolutionNote =
          '已记录为新的个人经验条目，下一次遇到同类错误时会自动关联本次教训。';
      }
      evolvedLesson = explanation.pitfallTip;
      evolvedStrategy = '复发时优先提示检查边界符号与前置概念，再进入微测验巩固。';
    }

    // 写入错题库、更新知识图谱薄弱态，并将本次经验沉淀回经验库供下一次纠错进化使用
    const mistake = this.repo.upsertMistake({
      fingerprint: parsed.fingerprint,
      language: parsed.language,
      filePath: req.filePath,
      line: parsed.line,
      errorMessage: parsed.normalizedMessage,
      codeContext: req.codeContext,
      source: req.source,
      editor: req.editor,
      nodeIds: matchedNodeIds,
      explanation,
    });

    for (const nodeId of matchedNodeIds) {
      this.repo.recordNodeMistake(nodeId);
    }

    this.repo.upsertExperience({
      language: parsed.language,
      nodeId: matchedNodeIds[0] ?? null,
      pattern: evolvedPattern,
      lesson: evolvedLesson || explanation.pitfallTip,
      teachingStrategy: evolvedStrategy,
    });

    return {
      mistake,
      graph: this.getGraphSnapshot(),
      cached: false,
    };
  }

  /** 对某个知识点或错题进行新手追问对话 */
  async followUp(params: {
    nodeId?: string;
    mistakeId?: string;
    question: string;
    uiLang?: UiLanguage;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  }): Promise<{ answer: string; isFallback: boolean }> {
    const node = params.nodeId ? this.repo.getNodeById(params.nodeId) : null;
    const mistake = params.mistakeId ? this.repo.getMistakeById(params.mistakeId) : null;
    const activePreset = this.secretStore.getActivePreset();

    if (!this.llmClient.canCall(activePreset)) {
      return {
        answer:
          params.uiLang === 'en'
            ? 'No LLM API Key is configured yet. Open Model Settings to add DeepSeek, Gemini, Claude, Qwen, Kimi, GPT, or local Ollama.'
            : '当前尚未配置大模型 API Key，无法进行自由追问对话。请前往「模型设置」填入 DeepSeek / Gemini / Claude / 千问 / Kimi / GPT 或本地 Ollama 地址后重试。',
        isFallback: true,
      };
    }

    const messages = buildFollowUpMessages({
      node,
      mistake,
      history: params.history,
      question: params.question,
      uiLang: params.uiLang,
    });
    const answer = await this.llmClient.chat(activePreset, messages, {
      temperature: 0.4,
    });
    return { answer: answer.trim(), isFallback: false };
  }
}
