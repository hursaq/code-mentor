import type {
  KnowledgeNode,
  MistakeRecord,
  NodeStatus,
  ReviewQuestion,
  ReviewQuestionType,
  ReviewQueueItem,
  SubmitReviewResult,
  SupportedLanguage,
  UiLanguage,
} from '@code-mentor/shared';
import type { SecretStore } from '../config/secretStore.js';
import type { MentorRepository, StoredReviewSession } from '../db/repositories.js';
import {
  extractJsonPayload,
  type OpenAICompatClient,
} from '../llm/openaiClient.js';
import {
  buildGradeAnswerMessages,
  buildReviewQuestionMessages,
  type LLMGradeResult,
  type LLMReviewQuestionResult,
} from '../llm/prompts.js';

/** 离线/未配 API Key 时的本地精编多题变体池（支持按历史出题自动避重轮换） */
function buildLocalFallbackQuestion(
  node: KnowledgeNode,
  latestMistake?: MistakeRecord,
  previousPrompts: string[] = [],
): LLMReviewQuestionResult {
  const pools: Record<string, LLMReviewQuestionResult[]> = {
    c_syntax_types: [
      {
        type: 'find_bug',
        prompt: '下面这段 C 代码编译会报错，请问问题出在哪一行？',
        codeSnippet: '1: #include <stdio.h>\n2: int main() {\n3:     int score = 95\n4:     printf("%d\\n", score);\n5:     return 0;\n6: }',
        options: [
          { key: 'A', label: '第 1 行头文件写错了' },
          { key: 'B', label: '第 3 行语句末尾缺少英文分号 `;`' },
          { key: 'C', label: '第 4 行不能用 %d 输出 int' },
          { key: 'D', label: '第 5 行 return 0 必须删除' },
        ],
        expectedAnswer: 'B',
        hint: '检查每一条声明或执行语句的结尾符号。',
        explanation: 'C 语言中每条语句必须以英文半角分号 `;` 结束，第 3 行 `int score = 95` 漏掉了分号，编译器通常会在第 4 行报错提示 expected `;`。',
      },
      {
        type: 'predict_output',
        prompt: '在 C 语言中，如果用 `printf("%d", 3.14);` 打印浮点数，最可能发生什么？',
        codeSnippet: '1: #include <stdio.h>\n2: int main() {\n3:     double price = 3.14;\n4:     printf("%d\\n", price);\n5:     return 0;\n6: }',
        options: [
          { key: 'A', label: '自动四舍五入输出 3' },
          { key: 'B', label: '格式占位符与类型不匹配，输出乱码/未定义行为（应改用 %f）' },
          { key: 'C', label: '原样输出 3.14' },
          { key: 'D', label: '编译并正常运行且无任何告警' },
        ],
        expectedAnswer: 'B',
        hint: '对照 double 对应的 printf 格式占位符。',
        explanation: '`%d` 对应整数 `int`，`double` 必须用 `%f` 或 `%.2f`；类型与格式符不匹配会让 `printf` 按错误字节规则读取数据。',
      },
    ],
    c_memory: [
      {
        type: 'find_bug',
        prompt: '下面这段 C 代码运行时可能直接崩溃（段错误），最核心的原因是什么？',
        codeSnippet: '1: #include <stdio.h>\n2: int main() {\n3:     int n = 0;\n4:     scanf("%d", n);\n5:     printf("%d\\n", n);\n6:     return 0;\n7: }',
        options: [
          { key: 'A', label: 'int n 不能初始化为 0' },
          { key: 'B', label: 'scanf 需要变量的内存地址，第 4 行漏掉了取地址符 `&`' },
          { key: 'C', label: 'printf 里必须写 &n' },
          { key: 'D', label: 'main 函数不能有返回值' },
        ],
        expectedAnswer: 'B',
        hint: '思考 scanf 是如何把键盘输入写进变量 n 对应的内存格子的。',
        explanation: '内存是一排带地址的字节。`scanf` 需要知道变量 `n` 在内存中的门牌号（`&n`）才能把输入存进去；直接传 `n`（值 0）会让程序往 0 号非法地址写数据从而段错误。',
      },
      {
        type: 'predict_output',
        prompt: '关于下面这段指针解引用代码，说法正确的是？',
        codeSnippet: '1: int *p = NULL;\n2: *p = 100;',
        options: [
          { key: 'A', label: '自动分配内存并存入 100' },
          { key: 'B', label: '解引用空指针，运行时触发段错误（Segmentation fault）' },
          { key: 'C', label: '把 p 的地址改成 100' },
          { key: 'D', label: '什么也不发生，静默忽略' },
        ],
        expectedAnswer: 'B',
        hint: 'NULL 代表 0 号无效地址，能往里面写数字吗？',
        explanation: '对 `NULL` 指针解引用（`*p`）相当于试图往无效内存地址写数据，操作系统会立刻终止程序。',
      },
    ],
    c_local_lifetime: [
      {
        type: 'predict_output',
        prompt: '下面这段 C 函数返回了局部变量 `x` 的地址，这种写法为什么极其危险？',
        codeSnippet: '1: int* make_num() {\n2:     int x = 42;\n3:     return &x;\n4: }',
        options: [
          { key: 'A', label: '没有问题，x 会永久保存 42' },
          { key: 'B', label: '函数返回后栈帧被回收，&x 变成悬空指针，读取结果未定义' },
          { key: 'C', label: 'int 不能在函数里定义' },
          { key: 'D', label: 'return 不能返回指针类型' },
        ],
        expectedAnswer: 'B',
        hint: '回忆函数栈帧的生命周期：函数 return 时局部变量去了哪里？',
        explanation: '普通局部变量 `x` 住在栈帧上，函数一返回栈空间就失效了。若想让数据活过函数调用，应使用返回值拷贝或 `malloc` 在堆上分配。',
      },
    ],
    py_indent_syntax: [
      {
        type: 'find_bug',
        prompt: '运行下面这段 Python 代码会直接报错，请找出原因：',
        codeSnippet: '1: score = 88\n2: if score >= 60\n3:     print("及格")',
        options: [
          { key: 'A', label: '第 1 行变量名不能叫 score' },
          { key: 'B', label: '第 2 行 if 条件末尾漏写了冒号 `:`' },
          { key: 'C', label: '第 3 行不能缩进 4 个空格' },
          { key: 'D', label: 'Python 字符串不能包含中文' },
        ],
        expectedAnswer: 'B',
        hint: 'Python 用冒号 + 缩进共同开启新代码块。',
        explanation: 'Python 中 `if` / `for` / `while` / `def` 语句头部末尾必须有英文冒号 `:`，紧接着下一行统一缩进表示代码块归属。',
      },
      {
        type: 'predict_output',
        prompt: '下面这段循环代码里，`print("统计完成")` 的位置会导致什么结果？',
        codeSnippet: '1: total = 0\n2: for price in [10, 20, 30]:\n3:     total += price\n4:     print("统计完成", total)',
        options: [
          { key: 'A', label: '只打印一次 "统计完成 60"' },
          { key: 'B', label: '打印 3 次，每次循环都打印一遍（因为它在 for 的缩进块内部）' },
          { key: 'C', label: '直接报 SyntaxError' },
          { key: 'D', label: '一次都不会打印' },
        ],
        expectedAnswer: 'B',
        hint: '观察第 4 行的左缩进和第 3 行是不是对齐的。',
        explanation: '第 4 行与第 3 行保持同样缩进，意味着它属于 `for` 循环体内部；如果想循环结束后只打印一次，必须把它取消缩进左对齐。',
      },
    ],
    py_containers: [
      {
        type: 'predict_output',
        prompt: '下面这段 Python 代码执行时会发生什么？',
        codeSnippet: '1: nums = [10, 20, 30]\n2: print(nums[3])',
        options: [
          { key: 'A', label: '输出 30' },
          { key: 'B', label: '输出 None' },
          { key: 'C', label: '抛出 IndexError: list index out of range' },
          { key: 'D', label: '自动扩容并输出 0' },
        ],
        expectedAnswer: 'C',
        hint: '列表下标从 0 开始数，3 个元素的最大合法下标是多少？',
        explanation: '长度为 3 的列表合法下标只有 `0, 1, 2`，访问 `nums[3]` 会越界触发 `IndexError`。',
      },
      {
        type: 'find_bug',
        prompt: '想从字典里安全读取可能不存在的键 `"vip"`，下面哪行写法会直接报 KeyError？',
        codeSnippet: '1: user = {"name": "Alice", "age": 20}\n2: level = user["vip"]\n3: print(level)',
        options: [
          { key: 'A', label: '第 1 行字典不能混存字符串和整数' },
          { key: 'B', label: '第 2 行直接用方括号读取不存在的键会抛 KeyError，建议用 user.get("vip", "普通")' },
          { key: 'C', label: '第 3 行 print 不能打印变量' },
          { key: 'D', label: '不会报错，level 会自动变成 None' },
        ],
        expectedAnswer: 'B',
        hint: '回忆 dict[key] 与 dict.get(key) 在键不存在时的区别。',
        explanation: '字典直接用 `user["vip"]` 取不存在的键会立即抛出 `KeyError`；用 `user.get("vip", 默认值)` 可以安全兜底。',
      },
    ],
    java_null_safety: [
      {
        type: 'predict_output',
        prompt: '下面这段 Java 代码运行时会抛出什么异常？',
        codeSnippet: '1: String name = null;\n2: System.out.println(name.length());',
        options: [
          { key: 'A', label: '输出 0' },
          { key: 'B', label: '抛出 NullPointerException' },
          { key: 'C', label: '输出 null' },
          { key: 'D', label: '编译阶段直接通过且无任何异常' },
        ],
        expectedAnswer: 'B',
        hint: 'name 这个引用目前指向真正的字符串对象吗？',
        explanation: '`name` 的值为 `null`，表示它没有指向任何堆中的 String 对象，对它调用 `.length()` 会直接抛出 `NullPointerException`。',
      },
    ],
  };

  const candidates = pools[node.id];
  if (candidates && candidates.length > 0) {
    const unseen = candidates.find((c) => !previousPrompts.includes(c.prompt));
    return unseen || candidates[previousPrompts.length % candidates.length];
  }

  // 通用基于最近错题的动态兜底题
  const snippet = latestMistake
    ? latestMistake.codeContext.slice(0, 420)
    : `// 知识点：${node.title}\n// 请回顾该概念的核心规则与常见边界陷阱`;

  return {
    type: 'find_bug',
    prompt: `关于知识点「${node.title}」，以下哪项理解是正确的？（${latestMistake ? '结合你最近的错题' : '基础巩固'}）`,
    codeSnippet: snippet,
    options: [
      { key: 'A', label: node.summary },
      { key: 'B', label: '编译器或解释器会自动猜出我的真实意图并替我修正所有逻辑错误' },
      { key: 'C', label: '只要代码能通过一次编译，运行时就绝对不会发生越界或空值异常' },
      { key: 'D', label: '变量作用域与内存生命周期对程序运行结果没有影响' },
    ],
    expectedAnswer: 'A',
    hint: `紧扣知识点核心：${node.title}`,
    explanation: `正确理解是：${node.summary}${latestMistake ? `\n历史避坑口诀：${latestMistake.explanation.pitfallTip}` : ''}`,
  };
}

const QUESTION_TYPE_ROTATION: ReviewQuestionType[] = ['find_bug', 'predict_output', 'mini_fix'];
const VARIATION_THEMES = [
  '购物结算/价格计算场景 + 边界条件变形',
  '学生成绩/排名统计场景 + 嵌套控制流变形',
  '用户登录/输入校验场景 + 常见新手误写陷阱',
  '倒计时/任务排队场景 + 循环与下标边界变形',
  '通讯录/配置读取场景 + 空值与数据结构交互',
  '小游戏计分/背包道具场景 + 函数调用与状态变更',
];

/** 间隔重复（SM-2）与交互式微测验（Check）服务 */
export class ReviewService {
  constructor(
    private readonly repo: MentorRepository,
    private readonly secretStore: SecretStore,
    private readonly llmClient: OpenAICompatClient,
  ) {}

  /** 计算当前最值得复习的易错知识点队列（按紧急程度与遗忘曲线排序） */
  getReviewQueue(language?: SupportedLanguage): ReviewQueueItem[] {
    const nodes = this.repo.listNodes(language);
    const now = Date.now();
    const items: ReviewQueueItem[] = [];

    for (const node of nodes) {
      if (node.status === 'untouched') continue;

      const dueAt = node.nextReviewAt ? Date.parse(node.nextReviewAt) : 0;
      const isDue = node.status === 'weak' || (dueAt > 0 && dueAt <= now);

      // 已掌握节点仅在到期复习时才重新浮现
      if (node.status === 'mastered' && !isDue) continue;

      let priorityScore = 0;
      let reason = '';

      if (node.status === 'weak') {
        priorityScore += 100 + node.mistakeCount * 15 + node.checkFailCount * 20;
        reason = `近期在此知识点出错 ${node.mistakeCount} 次，急需检验突破`;
      } else if (node.status === 'reviewing') {
        const overdueHours = dueAt > 0 ? Math.max(0, (now - dueAt) / 3_600_000) : 12;
        priorityScore += 50 + Math.min(40, overdueHours) + node.mistakeCount * 5;
        reason = isDue
          ? `已到间隔重复复习时间（当前连胜 ${node.checkPassStreak} 次）`
          : `巩固阶段，再通过 1 次检验即可晋升为已掌握`;
      } else {
        priorityScore += 20;
        reason = '已掌握知识点到期抽查，防遗忘复发';
      }

      const mistakes = this.repo.listMistakesByNodeId(node.id, 3);
      items.push({
        node,
        priorityScore: Math.round(priorityScore),
        reason,
        recentMistakeCount: node.mistakeCount,
        latestMistake: mistakes[0],
      });
    }

    items.sort((a, b) => b.priorityScore - a.priorityScore);
    return items;
  }

  /** 为指定知识点（或队列/图谱联想节点）生成一道防重复的微测验题 */
  async generateReviewQuestion(params: {
    nodeId?: string;
    language?: SupportedLanguage;
    preferredType?: ReviewQuestionType;
    uiLang?: UiLanguage;
  }): Promise<ReviewQuestion> {
    let targetNode: KnowledgeNode | null = null;
    const latestGlobal = this.repo.getLatestReviewSession();

    if (params.nodeId) {
      targetNode = this.repo.getNodeById(params.nodeId);
    } else {
      const queue = this.getReviewQueue(params.language);
      if (queue.length > 1 && latestGlobal) {
        // 队列有多个薄弱点时，优先轮换到非上一题刚考过的节点
        const other = queue.find((item) => item.node.id !== latestGlobal.nodeId);
        targetNode = (other || queue[0]).node;
      } else if (queue.length === 1) {
        targetNode = queue[0].node;
      }
    }

    // 错题不多或待复习队列为空时：沿知识图谱自动联想相邻/最久未考过的知识点，杜绝死盯同一节点
    if (!targetNode) {
      const all = this.repo.listNodes(params.language);
      const edges = this.repo.listEdges();
      const nodeMap = new Map(all.map((n) => [n.id, n]));

      if (latestGlobal) {
        const neighborIds = edges
          .filter((e) => e.fromId === latestGlobal.nodeId || e.toId === latestGlobal.nodeId)
          .map((e) => (e.fromId === latestGlobal.nodeId ? e.toId : e.fromId));
        const neighborCandidates = neighborIds
          .map((id) => nodeMap.get(id))
          .filter((n): n is KnowledgeNode => Boolean(n && n.id !== latestGlobal.nodeId))
          .sort((a, b) => {
            const ta = a.lastCheckedAt ? Date.parse(a.lastCheckedAt) : 0;
            const tb = b.lastCheckedAt ? Date.parse(b.lastCheckedAt) : 0;
            return ta - tb;
          });
        if (neighborCandidates.length > 0) {
          targetNode = neighborCandidates[0];
        }
      }

      if (!targetNode && all.length > 0) {
        const sorted = [...all]
          .filter((n) => !latestGlobal || all.length === 1 || n.id !== latestGlobal.nodeId)
          .sort((a, b) => {
            const ta = a.lastCheckedAt ? Date.parse(a.lastCheckedAt) : 0;
            const tb = b.lastCheckedAt ? Date.parse(b.lastCheckedAt) : 0;
            return ta - tb;
          });
        targetNode = sorted[0] ?? all[0];
      }
    }

    if (!targetNode) {
      throw new Error('知识图谱为空，无法生成复习题目');
    }

    const recentMistakes = this.repo.listMistakesByNodeId(targetNode.id, 3);
    const previousSessions = this.repo.listRecentReviewSessions(targetNode.id, 6);
    const edges = this.repo.listEdges();
    const relatedNodeTitles = edges
      .filter((e) => e.fromId === targetNode!.id || e.toId === targetNode!.id)
      .map((e) => (e.fromId === targetNode!.id ? e.toId : e.fromId))
      .map((id) => this.repo.getNodeById(id)?.title)
      .filter((t): t is string => Boolean(t))
      .slice(0, 4);

    // 自动轮换题型（find_bug -> predict_output -> mini_fix），避免每次都是同一种题型
    let nextType = params.preferredType;
    if (!nextType && previousSessions.length > 0) {
      const lastIdx = QUESTION_TYPE_ROTATION.indexOf(previousSessions[0].type);
      nextType = QUESTION_TYPE_ROTATION[(lastIdx + 1) % QUESTION_TYPE_ROTATION.length];
    }

    const variationSeed =
      VARIATION_THEMES[(previousSessions.length + Math.floor(Math.random() * 3)) % VARIATION_THEMES.length];

    const activePreset = this.secretStore.getActivePreset();

    let generated: LLMReviewQuestionResult;
    if (this.llmClient.canCall(activePreset)) {
      try {
        const messages = buildReviewQuestionMessages({
          node: targetNode,
          recentMistakes,
          preferredType: nextType,
          previousQuestions: previousSessions.map((s) => ({
            type: s.type,
            prompt: s.prompt,
            codeSnippet: s.codeSnippet,
          })),
          relatedNodeTitles,
          variationSeed,
          uiLang: params.uiLang,
        });
        const raw = await this.llmClient.chat(activePreset, messages, {
          jsonMode: true,
          temperature: 0.75,
        });
        const parsed = extractJsonPayload<LLMReviewQuestionResult>(raw);
        if (!parsed.prompt || !parsed.expectedAnswer) {
          throw new Error('模型生成的测验题目缺少必要字段');
        }
        generated = {
          type: parsed.type || nextType || 'find_bug',
          prompt: parsed.prompt.trim(),
          codeSnippet: parsed.codeSnippet || '',
          options: Array.isArray(parsed.options) && parsed.options.length > 0 ? parsed.options : undefined,
          expectedAnswer: String(parsed.expectedAnswer).trim(),
          hint: parsed.hint?.trim() || '先回忆一下该知识点的底层规则。',
          explanation: parsed.explanation?.trim() || targetNode.summary,
        };
      } catch {
        generated = buildLocalFallbackQuestion(
          targetNode,
          recentMistakes[0],
          previousSessions.map((s) => s.prompt),
        );
      }
    } else {
      generated = buildLocalFallbackQuestion(
        targetNode,
        recentMistakes[0],
        previousSessions.map((s) => s.prompt),
      );
    }

    const session = this.repo.saveReviewSession({
      nodeId: targetNode.id,
      language: targetNode.language,
      type: generated.type,
      prompt: generated.prompt,
      codeSnippet: generated.codeSnippet,
      options: generated.options,
      hint: generated.hint,
      expectedAnswer: generated.expectedAnswer,
      explanation: generated.explanation,
      basedOnMistakeId: recentMistakes[0]?.id,
    });

    return this.repo.toPublicReviewQuestion(session, targetNode.title);
  }

  /** 提交微测验作答 → 判题 → SM-2 调度并驱动图谱节点状态机更新 */
  async submitAnswer(
    questionId: string,
    userAnswer: string,
    uiLang?: UiLanguage,
  ): Promise<SubmitReviewResult> {
    const session = this.repo.getReviewSessionById(questionId);
    if (!session) {
      throw new Error(uiLang === 'en' ? 'Review question not found' : '未找到对应的复习题目记录');
    }
    const node = this.repo.getNodeById(session.nodeId);
    if (!node) {
      throw new Error(uiLang === 'en' ? 'Knowledge node not found' : '关联的知识图谱节点不存在');
    }

    const graded = await this.gradeSession(session, userAnswer.trim(), uiLang);

    this.repo.completeReviewSession({
      id: session.id,
      userAnswer: userAnswer.trim(),
      passed: graded.passed,
      score: graded.score,
      feedback: graded.feedback,
    });

    // 状态机与 SM-2 间隔重复计算
    const now = new Date();
    const previousStatus: NodeStatus = node.status;
    let newStatus: NodeStatus = previousStatus;
    let checkPassStreak = node.checkPassStreak;
    let checkFailCount = node.checkFailCount;
    let ef = node.easinessFactor;
    let intervalDays = node.intervalDays;

    if (graded.passed) {
      checkPassStreak += 1;
      const quality = graded.score >= 90 ? 5 : 4;
      ef = Math.max(1.3, ef + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));

      if (checkPassStreak === 1) {
        intervalDays = 1;
        newStatus = 'reviewing';
      } else if (checkPassStreak === 2) {
        intervalDays = 3;
        newStatus = 'mastered';
      } else {
        intervalDays = Math.max(3, Math.round(intervalDays * ef));
        newStatus = 'mastered';
      }
    } else {
      checkPassStreak = 0;
      checkFailCount += 1;
      ef = Math.max(1.3, ef - 0.25);
      intervalDays = 0;
      newStatus = 'weak';
    }

    const nextReviewDate = new Date(now.getTime() + intervalDays * 24 * 60 * 60 * 1000);
    const nextReviewAt = nextReviewDate.toISOString();

    this.repo.updateNodeMastery({
      nodeId: node.id,
      status: newStatus,
      checkPassStreak,
      checkFailCount,
      easinessFactor: Number(ef.toFixed(2)),
      intervalDays,
      nextReviewAt,
      lastCheckedAt: now.toISOString(),
    });

    return {
      questionId: session.id,
      nodeId: node.id,
      passed: graded.passed,
      score: graded.score,
      feedback: graded.feedback,
      expectedAnswer: session.expectedAnswer,
      previousStatus,
      newStatus,
      nextReviewAt,
    };
  }

  private async gradeSession(
    session: StoredReviewSession,
    userAnswer: string,
    uiLang?: UiLanguage,
  ): Promise<LLMGradeResult> {
    const isEn = uiLang === 'en';
    if (!userAnswer) {
      return {
        passed: false,
        score: 0,
        feedback: isEn
          ? `Answer cannot be empty. Explanation: ${session.explanation}`
          : `答案不能为空。参考解析：${session.explanation}`,
      };
    }

    // 单选题（find_bug / predict_output）本地即时精确判题
    if (session.options && session.options.length > 0) {
      const normalizedUser = userAnswer.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 1);
      const normalizedExpected = session.expectedAnswer
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, '')
        .slice(0, 1);
      const passed = normalizedUser !== '' && normalizedUser === normalizedExpected;
      return {
        passed,
        score: passed ? 100 : 0,
        feedback: passed
          ? isEn
            ? `Correct! ${session.explanation}`
            : `回答正确！${session.explanation}`
          : isEn
            ? `You chose ${normalizedUser || userAnswer}, expected ${normalizedExpected}. ${session.explanation}`
            : `本次选了 ${normalizedUser || userAnswer}，正确答案是 ${normalizedExpected}。${session.explanation}`,
      };
    }

    // 开放改错题（mini_fix）：优先调模型语义判题，未配 Key 时走归一化比对
    const activePreset = this.secretStore.getActivePreset();
    if (this.llmClient.canCall(activePreset)) {
      try {
        const messages = buildGradeAnswerMessages({
          language: session.language,
          prompt: session.prompt,
          codeSnippet: session.codeSnippet,
          expectedAnswer: session.expectedAnswer,
          userAnswer,
          uiLang,
        });
        const raw = await this.llmClient.chat(activePreset, messages, {
          jsonMode: true,
          temperature: 0.1,
        });
        const ai = extractJsonPayload<LLMGradeResult>(raw);
        return {
          passed: Boolean(ai.passed),
          score: Number.isFinite(ai.score) ? Math.max(0, Math.min(100, ai.score)) : ai.passed ? 85 : 30,
          feedback: ai.feedback?.trim() || session.explanation,
        };
      } catch {
        // 降级到本地归一化比对
      }
    }

    const clean = (s: string) => s.replace(/\s+/g, '').toLowerCase();
    const passed = clean(userAnswer) === clean(session.expectedAnswer);
    return {
      passed,
      score: passed ? 100 : 30,
      feedback: passed
        ? `修复正确！${session.explanation}`
        : `与参考修复略有差异，参考写法为：${session.expectedAnswer}。${session.explanation}`,
    };
  }
}
