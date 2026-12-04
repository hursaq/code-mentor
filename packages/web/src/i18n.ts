import type { KnowledgeNode, ModelProvider, NodeStatus, UiLanguage } from '@code-mentor/shared';

const STORAGE_KEY = 'codeMentor.uiLang';

let currentLang: UiLanguage = (() => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {
    // 忽略无存储环境
  }
  return 'zh';
})();

export function getUiLang(): UiLanguage {
  return currentLang;
}

export function setUiLang(lang: UiLanguage): void {
  currentLang = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // ignore
  }
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
}

/** 预置知识图谱节点英文映射（中文直接读取节点原文，英文自动切换地道心智模型） */
const NODE_EN_MAP: Record<string, { title: string; summary: string }> = {
  c_memory: {
    title: 'Memory = Addressed Bytes',
    summary: 'Every variable, pointer, and object lives in numbered bytes; types define how many bytes to read and how to interpret them.',
  },
  c_syntax_types: {
    title: 'Statements & Strict Types',
    summary: 'The C compiler relies on semicolons, braces, and explicit type declarations—missing syntax or format mismatches fail at compile time.',
  },
  c_stack_frame: {
    title: 'Call = Stack Frame = Copy',
    summary: 'Each function call opens a new stack frame. C passes arguments by value, so modifying a parameter only edits a local copy unless an address is passed.',
  },
  py_indent_syntax: {
    title: 'Indentation = Code Block',
    summary: 'Python replaces braces with colons and consistent indentation to define the scope of if, for, while, and def blocks.',
  },
  java_class_unit: {
    title: 'Class & Entry Point Unit',
    summary: 'Java code lives inside classes; a public class name must match its file name, and execution starts at public static void main.',
  },
  c_local_lifetime: {
    title: 'Locals Die on Return',
    summary: 'Ordinary local variables live on the stack and vanish once a function returns; returning their address creates a dangling pointer.',
  },
  c_array_bounds: {
    title: 'Arrays & Pointers: Bounds',
    summary: 'C arrays use indices 0..n-1 with no runtime bounds check; writing past the end silently corrupts memory or crashes.',
  },
  py_name_binding: {
    title: 'Name vs Object: Binding',
    summary: 'Assignment in Python attaches a name tag to an object instead of copying it; mutating a shared list affects every alias.',
  },
  java_primitives_refs: {
    title: 'Primitives vs References',
    summary: 'int/double hold raw values while String/arrays/objects hold references to heap objects—compare Strings with .equals(), not ==.',
  },
  c_heap_malloc: {
    title: 'Heap & malloc: Outlive Call',
    summary: 'malloc rents heap memory that survives function return, but you must check for NULL and pair every allocation with free.',
  },
  py_types_mutability: {
    title: 'Dynamic Types & Mutability',
    summary: 'str/tuple are immutable while list/dict are mutable; avoid mixing incompatible types or using mutable default arguments.',
  },
  java_null_safety: {
    title: 'Null Safety (NPE Defense)',
    summary: 'A null reference points to no object on the heap; calling any method or field on it triggers NullPointerException.',
  },
  c_linked_struct: {
    title: 'Linked List = Struct + Addr',
    summary: 'Structs group fields and pointers link scattered heap nodes; updating pointers in the wrong order breaks or loops the chain.',
  },
  py_containers: {
    title: 'Python Containers & Cost',
    summary: 'Out-of-range lists raise IndexError and missing keys raise KeyError; list head inserts and linear scans hide O(n) cost.',
  },
  java_oop_collections: {
    title: 'OOP, Generics & Collections',
    summary: 'Access modifiers, method overriding, generic type erasure, and ArrayList bounds are classic Java structural pitfalls.',
  },
  core_complexity: {
    title: 'Count Ops: Physical Cost',
    summary: 'Hardware performs a finite number of operations per second—nested loops, deep recursion, or infinite loops decide speed vs timeout.',
  },
  core_machine_literal: {
    title: 'Machines Do Not Guess',
    summary: 'Programs run literally what you wrote rather than what you meant: division by zero, missing files, and edge cases must be handled explicitly.',
  },
  core_predict_verify: {
    title: 'Understand = Predict → Check',
    summary: 'True mastery means predicting memory state and output before running code, then verifying your mental model through checks.',
  },
};

export function localizeNodeTitle(node: KnowledgeNode): string {
  if (currentLang === 'en' && NODE_EN_MAP[node.id]) {
    return NODE_EN_MAP[node.id].title;
  }
  return node.title;
}

export function localizeNodeSummary(node: KnowledgeNode): string {
  if (currentLang === 'en' && NODE_EN_MAP[node.id]) {
    return NODE_EN_MAP[node.id].summary;
  }
  return node.summary;
}

export function localizeStatus(status: NodeStatus, isFocus = false): string {
  if (currentLang === 'en') {
    if (isFocus && status === 'weak') return 'Focus · Weak';
    const map: Record<NodeStatus, string> = {
      untouched: 'Untouched',
      weak: 'Weak Spot',
      reviewing: 'Reviewing',
      mastered: 'Mastered',
    };
    return map[status];
  }
  if (isFocus && status === 'weak') return '当前卡点 · 薄弱告警';
  const map: Record<NodeStatus, string> = {
    untouched: '未触及',
    weak: '薄弱告警',
    reviewing: '巩固中',
    mastered: '已掌握',
  };
  return map[status];
}

export function localizeProvider(provider: ModelProvider): string {
  if (currentLang === 'en') {
    const map: Record<ModelProvider, string> = {
      openai: 'OpenAI Compatible',
      gemini: 'Google Gemini Native',
      anthropic: 'Anthropic Claude Native',
    };
    return map[provider] || 'OpenAI Compatible';
  }
  const map: Record<ModelProvider, string> = {
    openai: 'OpenAI 兼容协议',
    gemini: 'Google Gemini 原生',
    anthropic: 'Anthropic Claude 原生',
  };
  return map[provider] || 'OpenAI 兼容协议';
}

const DICT = {
  zh: {
    liveSubtitle: 'live — 状态由你的错题与检验结果实时驱动',
    tabGraph: '知识图谱',
    tabExplain: '新手讲解',
    tabReview: '易错复习',
    tabSettings: '模型设置',
    allLanguages: '全部语言',
    legendMastered: '已掌握',
    legendFocus: '当前卡点',
    legendWeak: '易错薄弱',
    legendReviewing: '巩固中',
    legendUntouched: '未触及',
    graphHint: '拖拽平移 · 滚轮缩放 · 点击节点查看错题与测验',
    timelineTitle: '错题记忆时间线',
    btnManualError: '+ 手动贴报错',
    reviewQueueTitle: '今日待复习队列',
    btnRefresh: '刷新',
    emptyMistakes: '还没有记录到报错。在 VS Code / Visual Studio 保存或运行出错、通过 CLI 监听老旧编辑器，或点击「+ 手动贴报错」即可体验新手教学。',
    noMistakeMemory: '暂无错题记忆',
    manualCardTitle: '手动提交代码报错（兼容任意老旧编辑器）',
    btnBackList: '返回错题列表',
    labelProgLang: '编程语言',
    labelFileName: '文件名（可选）',
    labelErrorMsg: '编译器 / 终端报错信息（必填）',
    placeholderError: '把 Dev-C++ / 终端 / 编辑器里的报错粘贴到这里...',
    labelCodeSnippet: '出错附近的代码片段',
    placeholderCode: '粘贴出错的几行代码，导师会按新手视角一步步讲透...',
    btnAnalyzeNow: '开始新手讲解并写入知识图谱',
    btnAnalyzing: '导师正在分析中...',
    toastNeedError: '请先粘贴报错信息',
    toastAnalyzed: '讲解完成，已自动更新知识图谱！',
    sec1Title: '① 人话翻译报错',
    modeFallback: '本地规则模式',
    modeAi: 'AI 新手导师',
    sec2Title: '② 底层原因拆解（为什么计算机会报错？）',
    btnCheckThis: '立即测验此知识点',
    sec3Title: '③ 一步步修改思路（先自己试着改）',
    pitfallPrefix: '防踩坑口诀：',
    sec4Title: '④ 参考修复对比（Diff · 默认折叠防直接抄答案）',
    btnExpandDiff: '展开参考代码',
    btnCollapseDiff: '收起参考代码',
    diffBad: '− 报错原片段',
    diffGood: '+ 参考修复片段',
    followUpTitle: '没听懂？继续向导师追问',
    followUpPlaceholder: '例如：能举一个更简单的生活例子吗？为什么这里不能直接写 == ？',
    btnSendFollowUp: '追问',
    btnThinking: '思考中...',
    emptyQueue: '当前没有待复习的薄弱点！写代码出错后，系统会自动将易错点加入间隔重复队列。',
    reviewCardTitle: '易错知识点微测验（Check 驱动图谱状态）',
    reviewEmptyDesc: '你目前还没有触发过易错记录，也可以点击下方按钮抽一道基础骨架概念题进行热身检验。',
    reviewDueDescPrefix: '当前有',
    reviewDueDescSuffix: '个历史易错知识点等待巩固。每完成一次微测验（找 Bug / 预测输出 / 微改错），系统会自动按遗忘曲线安排复习，并推动图谱节点晋升为「亮白已掌握」。',
    btnStartDue: '开始复习最紧急的易错点',
    btnStartWarmup: '开始基础概念热身测验',
    generatingCheck: '正在结合你的历史错题生成防重复微测验...',
    typeFindBug: '找 Bug 检验',
    typePredict: '预测执行结果',
    typeMiniFix: '微改错实战',
    miniFixLabel: '请输入你修正后的关键代码：',
    miniFixPlaceholder: '写出修正后的代码行...',
    btnSubmitCheck: '提交检验',
    btnGrading: '判题中...',
    btnHint: '查看提示',
    btnNextQuestion: '换一题 / 下一题',
    hintPrefix: '提示：',
    needAnswer: '请先选择选项或填写修正代码',
    checkPassed: '✓ 检验通过！',
    checkFailed: '✕ 暂未通过，已留在待复习队列',
    statusTransition: '图谱状态：',
    drawerLoading: '加载节点详情中...',
    drawerStatsMistakes: '累计出错',
    drawerStatsStreak: '测验连胜',
    drawerTimes: '次',
    drawerStartCheck: '发起此知识点微测验（Check）',
    drawerPrereq: '前置依赖概念',
    drawerRootHint: '底层起点概念',
    drawerDeps: '延伸后继概念',
    drawerLeafHint: '当前分支末端概念',
    drawerMistakes: '关联历史错题',
    drawerNoMistakes: '你还没有在这个知识点上踩过坑。',
    settingsHeader: '大模型 API 预设（支持 DeepSeek / Gemini / Claude / 通义千问 / Kimi / GPT / Ollama）',
    btnTestConn: '测试当前模型连通性',
    btnTesting: '测试连接中...',
    securityNote: '安全说明：API Key 仅通过本机加密凭据存储（Windows DPAPI / VS Code SecretStorage），绝不会写入你的代码项目或明文日志。',
    badgeActive: '当前使用中',
    keyLocal: '本地免密',
    keyUnset: '未配置',
    btnActivate: '启用',
    btnEdit: '编辑 / 填 Key',
    btnDelete: '删除',
    formEditTitle: '编辑预设：',
    formAddTitle: '新增自定义模型预设',
    btnSwitchAdd: '改为新增预设',
    labelDisplayName: '显示名称',
    labelProvider: '接口协议类型',
    labelBaseUrl: 'Base URL（接口地址）',
    labelModelName: '模型名称（Model）',
    labelApiKey: 'API Key（留空则保持原有密钥不变）',
    btnSavePreset: '安全保存并启用',
    backupTitle: '本地数据备份与导出',
    backupDesc: '所有错题、知识图谱与记忆库全部保存在本机 SQLite 单文件中，支持随时一键导出备份或复习文档：',
    btnExportJson: '导出完整 JSON 备份',
    btnExportMd: '导出 Markdown 复习手册',
    toastSwitched: '已切换激活模型',
    toastDeleted: '已删除预设',
    toastSaved: '模型预设已安全加密保存并启用',
    toastFillUrlModel: '请填写完整的 Base URL 和模型名称',
    toastCaptured: '已自动识别并讲解报错：',
  },
  en: {
    liveSubtitle: 'live — statuses derive from your check outcomes',
    tabGraph: 'Knowledge Graph',
    tabExplain: 'Tutor Explain',
    tabReview: 'Review',
    tabSettings: 'Models',
    allLanguages: 'All Langs',
    legendMastered: 'Mastered',
    legendFocus: 'Focus',
    legendWeak: 'Weak',
    legendReviewing: 'Reviewing',
    legendUntouched: 'Untouched',
    graphHint: 'Drag to pan · scroll to zoom · click any node for mistakes & checks',
    timelineTitle: 'Mistake Timeline',
    btnManualError: '+ Paste Error',
    reviewQueueTitle: 'Due Review Queue',
    btnRefresh: 'Refresh',
    emptyMistakes: 'No errors recorded yet. Save or run code with errors in VS Code / Visual Studio, use CLI watch mode for legacy editors, or click "+ Paste Error".',
    noMistakeMemory: 'No mistakes recorded yet',
    manualCardTitle: 'Submit Error Manually (Works with Any Editor)',
    btnBackList: 'Back to List',
    labelProgLang: 'Language',
    labelFileName: 'File Name (Optional)',
    labelErrorMsg: 'Compiler / Runtime Error Message (Required)',
    placeholderError: 'Paste error output from Dev-C++, terminal, or any editor...',
    labelCodeSnippet: 'Code Context Near the Error',
    placeholderCode: 'Paste the code lines around the error for beginner-friendly guidance...',
    btnAnalyzeNow: 'Explain & Update Knowledge Graph',
    btnAnalyzing: 'Analyzing...',
    toastNeedError: 'Please paste an error message first',
    toastAnalyzed: 'Explanation ready and Knowledge Graph updated!',
    sec1Title: '1. Plain-English Error Translation',
    modeFallback: 'Local Fallback',
    modeAi: 'AI Novice Tutor',
    sec2Title: '2. Why Did the Computer Reject This?',
    btnCheckThis: 'Quiz This Concept',
    sec3Title: '3. Step-by-Step Fix Guide (Try Yourself First)',
    pitfallPrefix: 'Rule of Thumb: ',
    sec4Title: '4. Reference Fix Diff (Collapsed by Default)',
    btnExpandDiff: 'Show Reference Fix',
    btnCollapseDiff: 'Hide Reference Fix',
    diffBad: '− Original Code',
    diffGood: '+ Suggested Fix',
    followUpTitle: 'Still Confused? Ask a Follow-Up',
    followUpPlaceholder: 'e.g. Can you give a simpler real-life analogy? Why not use == here?',
    btnSendFollowUp: 'Ask',
    btnThinking: 'Thinking...',
    emptyQueue: 'No weak concepts due right now! Future coding errors will be automatically queued here.',
    reviewCardTitle: 'Micro-Check Review (Drives Graph Status)',
    reviewEmptyDesc: 'You have no weak concepts queued yet. Click below to warm up with a foundational concept check.',
    reviewDueDescPrefix: 'You have',
    reviewDueDescSuffix: 'weak concept(s) ready for review. Passing checks (Find Bug / Predict Output / Mini Fix) advances nodes to Mastered.',
    btnStartDue: 'Review Top Priority Concept',
    btnStartWarmup: 'Start Warm-Up Check',
    generatingCheck: 'Generating a fresh non-repeating micro-check...',
    typeFindBug: 'Find the Bug',
    typePredict: 'Predict Output',
    typeMiniFix: 'Mini Fix',
    miniFixLabel: 'Enter your fixed code line(s):',
    miniFixPlaceholder: 'Type the corrected code here...',
    btnSubmitCheck: 'Submit Check',
    btnGrading: 'Grading...',
    btnHint: 'Show Hint',
    btnNextQuestion: 'Next / Another',
    hintPrefix: 'Hint: ',
    needAnswer: 'Please choose an option or enter your fix first',
    checkPassed: '✓ Check Passed!',
    checkFailed: '✕ Not Quite Yet — Kept in Review Queue',
    statusTransition: 'Node Status: ',
    drawerLoading: 'Loading concept details...',
    drawerStatsMistakes: 'Mistakes',
    drawerStatsStreak: 'Pass Streak',
    drawerTimes: '',
    drawerStartCheck: 'Start Micro-Check for This Node',
    drawerPrereq: 'Prerequisites',
    drawerRootHint: 'Foundational root concept',
    drawerDeps: 'Leads To',
    drawerLeafHint: 'Terminal concept in this branch',
    drawerMistakes: 'Related Past Mistakes',
    drawerNoMistakes: 'No mistakes logged on this concept yet.',
    settingsHeader: 'LLM Model Presets (DeepSeek / Gemini / Claude / Qwen / Kimi / GPT / Ollama)',
    btnTestConn: 'Test Active Connection',
    btnTesting: 'Testing...',
    securityNote: 'Security: API keys are stored encrypted locally (Windows DPAPI / VS Code SecretStorage) and never written to your project or logs.',
    badgeActive: 'Active',
    keyLocal: 'Local (No Key)',
    keyUnset: 'Not Set',
    btnActivate: 'Use',
    btnEdit: 'Edit / Set Key',
    btnDelete: 'Delete',
    formEditTitle: 'Edit Preset: ',
    formAddTitle: 'Add Custom Model Preset',
    btnSwitchAdd: 'New Preset Instead',
    labelDisplayName: 'Display Name',
    labelProvider: 'API Protocol',
    labelBaseUrl: 'Base URL',
    labelModelName: 'Model Name',
    labelApiKey: 'API Key (leave empty to keep existing)',
    btnSavePreset: 'Save Securely & Activate',
    backupTitle: 'Local Backup & Export',
    backupDesc: 'All mistakes and knowledge graph states live in a single local SQLite file. Export anytime:',
    btnExportJson: 'Export JSON Backup',
    btnExportMd: 'Export Markdown Study Notes',
    toastSwitched: 'Active model switched',
    toastDeleted: 'Preset deleted',
    toastSaved: 'Model preset encrypted, saved, and activated',
    toastFillUrlModel: 'Please enter both Base URL and Model Name',
    toastCaptured: 'Auto-detected & explained error: ',
  },
} as const;

export type I18nKey = keyof typeof DICT.zh;

export function t(key: I18nKey): string {
  return DICT[currentLang][key];
}
