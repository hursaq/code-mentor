import type {
  KnowledgeNode,
  LearningExperience,
  MistakeRecord,
  ReviewQuestionType,
  SupportedLanguage,
  UiLanguage,
} from '@code-mentor/shared';
import type { ChatMessage } from './openaiClient.js';

export interface LLMErrorAnalysisResult {
  plainTranslation: string;
  rootCause: string;
  fixSteps: string[];
  originalCodeSnippet: string;
  fixedCodeSnippet: string;
  diffSummary: string;
  pitfallTip: string;
  isRecurrent?: boolean;
  evolutionNote?: string;
  evolvedExperience?: {
    pattern: string;
    lesson: string;
    teachingStrategy: string;
  };
  matchedNodeIds: string[];
  newNodes?: Array<{
    id: string;
    title: string;
    summary: string;
    layer: number;
    parentNodeId: string;
    relation?: string;
  }>;
}

export interface LLMReviewQuestionResult {
  type: ReviewQuestionType;
  prompt: string;
  codeSnippet: string;
  options?: Array<{ key: string; label: string }>;
  expectedAnswer: string;
  hint: string;
  explanation: string;
}

export interface LLMGradeResult {
  passed: boolean;
  score: number;
  feedback: string;
}

/** 构造面向纯新手的“四段式讲解 + 自我进化经验复用 + 知识图谱归因/动态生长”Prompt */
export function buildErrorAnalysisMessages(params: {
  language: SupportedLanguage;
  filePath: string;
  line: number | null;
  errorMessage: string;
  codeContext: string;
  existingNodes: KnowledgeNode[];
  pastExperiences?: LearningExperience[];
  similarMistakes?: MistakeRecord[];
  uiLang?: UiLanguage;
}): ChatMessage[] {
  const isEn = params.uiLang === 'en';
  const langRule = isEn
    ? 'IMPORTANT: All output fields (plainTranslation, rootCause, fixSteps, diffSummary, pitfallTip, evolutionNote, evolvedExperience, and any new node title/summary) MUST be written in clear, beginner-friendly English.'
    : '注意：所有解释文字一律使用通俗易懂的简体中文。';
  const nodeCatalog = params.existingNodes
    .map((n) => `- id: "${n.id}" | 语言: ${n.language} | 层级: ${n.layer} | 标题: ${n.title}`)
    .join('\n');

  const experienceBlock =
    params.pastExperiences && params.pastExperiences.length > 0
      ? params.pastExperiences
          .slice(0, 6)
          .map(
            (e, i) =>
              `${i + 1}. [已触发 ${e.hitCount} 次] 模式：${e.pattern} | 已沉淀经验：${e.lesson} | 上次教学策略：${e.teachingStrategy || '常规讲解'}`,
          )
          .join('\n')
      : '暂无历史沉淀经验（这是该语言的新起点）。';

  const similarBlock =
    params.similarMistakes && params.similarMistakes.length > 0
      ? params.similarMistakes
          .slice(0, 3)
          .map(
            (m, i) =>
              `${i + 1}. 文件 ${m.filePath}（已出现 ${m.occurrences} 次）报错：${m.errorMessage} | 此前口诀：${m.explanation.pitfallTip}`,
          )
          .join('\n')
      : '暂无相似历史错题。';

  const systemPrompt = `你是一位极其耐心、擅长教导零基础编程新手、且具备「自我进化记忆」能力的资深导师（CodeMentor）。
当用户写代码报错时，你要像面对一位真正的新手一样讲解：禁止只丢冷冰冰的术语，必须先说人话、再讲底层原因（配合生动的生活比喻）、再给修改思路，最后才给可折叠的修复代码参考。

【自我进化要求】：
你会看到该用户历史上沉淀的「个人易错经验库」和「相似历史错题」。
1. 如果本次错误与历史错题属于同一类老毛病，请在 isRecurrent 设为 true，并在 evolutionNote 中温和提醒用户“这和之前的 XX 错误同源”，**主动切换一个比上次更直白的新比喻或更具体的自检清单**，避免把用户没记住的旧讲法再念一遍！
2. 每次纠错都要在 evolvedExperience 中提炼/升级一条可复用于“下一次纠错”的经验（包含易错模式 pattern、精炼防坑经验 lesson、下次遇到同类错误时更有效的教学策略 teachingStrategy）。

同时，你需要把这次错误归因到下方现有的「知识图谱节点」中（优先归因到 1~2 个最根本的前置概念节点）。
**只有当现有节点确实无法准确涵盖该错误对应的核心知识点时**，才允许在 newNodes 中新增最多 1 个高度凝练的心智模型节点（标题类似“内存 = 一排带地址的字节”风格，简短有力），并指定它挂接在哪个已有 parentNodeId 下游。

你必须只输出严格合法的 JSON 对象，结构如下：
{
  "plainTranslation": "用一句通俗大白话翻译报错信息，零术语门槛",
  "rootCause": "用新手能听懂的方式拆解底层原因（建议带一个生活化比喻，说明计算机为什么会这么处理）",
  "fixSteps": ["修改思路第 1 步（不要直接贴整段答案）", "修改思路第 2 步", "验证方法"],
  "originalCodeSnippet": "引发错误的精简代码片段",
  "fixedCodeSnippet": "修正后的对应代码片段",
  "diffSummary": "简要说明改动了哪一行、为什么要这样改",
  "pitfallTip": "一句话防踩坑口诀（方便记忆）",
  "isRecurrent": false,
  "evolutionNote": "说明本次纠错如何结合了历史经验（若是首次遇到，说明已将本次错因沉淀为新经验供下次提前预警）",
  "evolvedExperience": {
    "pattern": "简短的易错习惯名称（如：scanf 忘记加取地址符 &）",
    "lesson": "供下一次纠错参考的精炼经验结论",
    "teachingStrategy": "下次若再犯同类错误应采用的升级讲解角度或检查口诀"
  },
  "matchedNodeIds": ["从下方目录中选出 1~2 个已有节点 id"],
  "newNodes": [
    {
      "id": "custom_简短英文标识",
      "title": "新知识点凝练标题（不超过18字）",
      "summary": "一句话解释该知识点",
      "layer": 3,
      "parentNodeId": "挂接的已有前置节点 id",
      "relation": "引出"
    }
  ]
}
注意：如果已有节点已经能准确覆盖，请让 newNodes 为空数组 []。${langRule}`;

  const userPrompt = `【编程语言】${params.language}
【文件与行号】${params.filePath}${params.line ? ` (第 ${params.line} 行)` : ''}
【原始报错】
${params.errorMessage}

【出错代码上下文】
\`\`\`${params.language}
${params.codeContext.slice(0, 2200)}
\`\`\`

【用户历史沉淀的个人纠错经验库（自我进化参考）】
${experienceBlock}

【用户此前最相似的历史错题】
${similarBlock}

【当前已有知识图谱节点目录】
${nodeCatalog}

请严格按要求返回 JSON。`;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];
}

/** 构造基于历史错题 + 历史避重 + 图谱关联举一反三的交互式微测验生成 Prompt */
export function buildReviewQuestionMessages(params: {
  node: KnowledgeNode;
  recentMistakes: MistakeRecord[];
  preferredType?: ReviewQuestionType;
  previousQuestions?: Array<{ type: ReviewQuestionType; prompt: string; codeSnippet: string }>;
  relatedNodeTitles?: string[];
  variationSeed?: string;
  uiLang?: UiLanguage;
}): ChatMessage[] {
  const isEn = params.uiLang === 'en';
  const langRule = isEn
    ? 'IMPORTANT: Write prompt, options labels, hint, and explanation in clear, beginner-friendly English.'
    : '所有题目文案、选项、提示与解析一律使用简体中文。';
  const mistakeText =
    params.recentMistakes.length > 0
      ? params.recentMistakes
          .slice(0, 3)
          .map(
            (m, i) =>
              `错题 ${i + 1}（发生 ${m.occurrences} 次）：\n报错：${m.errorMessage}\n代码：\n${m.codeContext.slice(0, 500)}\n原避坑口诀：${m.explanation.pitfallTip}`,
          )
          .join('\n\n')
      : '暂无具体代码快照，请围绕该知识点的典型新手易错场景自由联想出题。';

  const historyBlock =
    params.previousQuestions && params.previousQuestions.length > 0
      ? params.previousQuestions
          .slice(0, 6)
          .map(
            (q, i) =>
              `${i + 1}. [${q.type}] ${q.prompt.slice(0, 60)} | 代码特征：${q.codeSnippet.replace(/\s+/g, ' ').slice(0, 90)}`,
          )
          .join('\n')
      : '暂无历史出题记录。';

  const relatedBlock =
    params.relatedNodeTitles && params.relatedNodeTitles.length > 0
      ? params.relatedNodeTitles.join('、')
      : '无';

  const typeRule = params.preferredType
    ? `本题请必须使用 "${params.preferredType}" 题型（以保证与上一题体验轮换）。`
    : '请在 "find_bug"（找 Bug 单选）、"predict_output"（预测输出单选）、"mini_fix"（简短改错题）中选择最适合检验该知识点理解的题型。';

  const systemPrompt = `你是 CodeMentor 的复习检验出题官，核心理念是「理解 = 能预测，学习 = 预测 → 验证」。
请根据用户的知识点与真实历史错题，出一道**短小精悍、能在 30 秒内完成、直击易错本质、且富有举一反三联想性**的微测验题。

【防重复与联想拓展硬性要求】：
1. 仔细查看下方「历史已出过的题目」——**绝对禁止照搬或微调旧题**！必须更换全新的生活/小项目场景（如购物车、成绩统计、密码校验、倒计时、温度换算、排队系统等）、全新的变量名和不同的易错变形角度（例如：如果以前考过 if 漏冒号，这次就联想考 def/while 缩进块归属、嵌套分支对齐、或与关联知识点结合的复合小坑）。
2. 可以适度结合下方「图谱关联概念」进行举一反三，帮助新手把孤立错题串成知识网络。
3. ${typeRule}

严格返回 JSON：
{
  "type": "find_bug" | "predict_output" | "mini_fix",
  "prompt": "清晰的中文题目说明",
  "codeSnippet": "精简的代码片段（6~14 行，带行号注释更佳）",
  "options": [
    { "key": "A", "label": "选项 A 描述" },
    { "key": "B", "label": "选项 B 描述" },
    { "key": "C", "label": "选项 C 描述" },
    { "key": "D", "label": "选项 D 描述" }
  ],
  "expectedAnswer": "若为单选题只填单个大写字母如 B；若为 mini_fix 填修复后的关键代码行",
  "hint": "新手卡住时可查看的一句话提示（不直接泄露答案）",
  "explanation": "提交后的通俗原理解析（简体中文）"
}
注意：当 type 为 "mini_fix" 时，options 请省略或设为空数组 []。${langRule}`;

  const userPrompt = `【待复习知识点】${params.node.title}（语言：${params.node.language}）
【概念说明】${params.node.summary}
【可举一反三的图谱关联概念】${relatedBlock}
【本次联想切入方向提示】${params.variationSeed || '切换全新场景与边界变形'}
【用户历史易错记录】
${mistakeText}

【历史已出过的题目（严禁雷同！）】
${historyBlock}

请生成一道全新场景、不重复的高质量微测验题（严格 JSON）。`;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];
}

/** 构造开放题（mini_fix）智能判题 Prompt */
export function buildGradeAnswerMessages(params: {
  language: SupportedLanguage;
  prompt: string;
  codeSnippet: string;
  expectedAnswer: string;
  userAnswer: string;
  uiLang?: UiLanguage;
}): ChatMessage[] {
  const isEn = params.uiLang === 'en';
  return [
    {
      role: 'system',
      content: `你是编程新手复习判题老师。请判断用户的改错答案是否真正修复了代码的核心问题（允许变量名、空格风格或等价写法的合理差异）。
严格返回 JSON：
{
  "passed": true 或 false,
  "score": 0 到 100 的整数（>= 70 视为通过）,
  "feedback": "${isEn ? 'Encouraging beginner-friendly feedback in English (2-4 sentences).' : '面向新手的鼓励式点评与具体修正说明（简体中文，2~4 句话）'}"
}`,
    },
    {
      role: 'user',
      content: `【语言】${params.language}
【题目】${params.prompt}
【题目代码】
${params.codeSnippet}
【参考修复答案】
${params.expectedAnswer}
【用户提交的答案】
${params.userAnswer}

请给出判分 JSON。`,
    },
  ];
}

/** 构造错题/节点追问对话 Prompt */
export function buildFollowUpMessages(params: {
  node?: KnowledgeNode | null;
  mistake?: MistakeRecord | null;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  question: string;
  uiLang?: UiLanguage;
}): ChatMessage[] {
  const isEn = params.uiLang === 'en';
  const contextParts: string[] = [];
  if (params.node) {
    contextParts.push(`当前讨论知识点：「${params.node.title}」（${params.node.summary}）`);
  }
  if (params.mistake) {
    contextParts.push(
      `关联历史错题：\n报错：${params.mistake.errorMessage}\n代码：\n${params.mistake.codeContext.slice(0, 800)}`,
    );
  }

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: isEn
        ? `You are CodeMentor, a patient programming tutor for beginners. Reply in clear, friendly English with simple everyday analogies.\n${contextParts.join('\n\n')}`
        : `你是面向零基础新手的编程导师 CodeMentor。请全程使用简体中文、通俗易懂的口吻回答追问，善用生活比喻，避免堆砌晦涩术语。\n${contextParts.join('\n\n')}`,
    },
  ];

  for (const turn of (params.history || []).slice(-6)) {
    messages.push({ role: turn.role, content: turn.content });
  }
  messages.push({ role: 'user', content: params.question });
  return messages;
}
