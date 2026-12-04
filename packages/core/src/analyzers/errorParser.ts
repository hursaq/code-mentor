import crypto from 'node:crypto';
import path from 'node:path';
import type {
  NoviceExplanation,
  SupportedLanguage,
  UiLanguage,
} from '@code-mentor/shared';
import { SKELETON_NODES } from '../graph/skeletons.js';

export interface ParsedErrorInfo {
  language: SupportedLanguage;
  normalizedMessage: string;
  errorType: string;
  line: number | null;
  column: number | null;
  fingerprint: string;
}

/** 根据文件扩展名推断语言 */
export function detectLanguageFromPath(filePath: string): SupportedLanguage {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.c' || ext === '.h' || ext === '.cpp' || ext === '.cc' || ext === '.cxx') {
    return 'c';
  }
  if (ext === '.py' || ext === '.pyw') {
    return 'python';
  }
  if (ext === '.java') {
    return 'java';
  }
  return 'general';
}

/**
 * 解析 C (gcc/g++)、Python、Java (javac/JVM) 报错文本，提取核心错误类型与行列号，
 * 并生成去重指纹（同一文件同一位置同类错误防抖合并）。
 */
export function parseCompilerOrRuntimeError(input: {
  language: SupportedLanguage;
  filePath: string;
  errorMessage: string;
  line?: number;
  column?: number;
}): ParsedErrorInfo {
  const raw = input.errorMessage.trim();
  const lang =
    input.language === 'general' ? detectLanguageFromPath(input.filePath) : input.language;

  let line = input.line ?? null;
  let column = input.column ?? null;
  let errorType = 'CompilerOrRuntimeError';
  let normalized = raw;

  if (lang === 'c') {
    // 匹配 gcc/g++：main.c:12:5: error: expected ';' before 'return'
    const gccMatch = raw.match(/:(\d+):(\d+):\s*(?:fatal\s+)?(error|warning):\s*(.+)/i);
    if (gccMatch) {
      line = line ?? Number(gccMatch[1]);
      column = column ?? Number(gccMatch[2]);
      errorType = gccMatch[3].toLowerCase() === 'warning' ? 'CWarning' : 'CCompileError';
      normalized = gccMatch[4].trim();
    } else if (/segmentation fault|sigsegv|0xc0000005/i.test(raw)) {
      errorType = 'SegmentationFault';
      normalized = 'Segmentation fault (非法内存访问/段错误)';
    }
  } else if (lang === 'python') {
    // 匹配 Python Traceback 行号：File "a.py", line 14
    const pyLine = raw.match(/File\s+"[^"]+",\s+line\s+(\d+)/i);
    if (pyLine) {
      line = line ?? Number(pyLine[1]);
    }
    // 匹配最后一行异常名：IndexError: list index out of range
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const lastLine = lines[lines.length - 1] || raw;
    const pyErr = lastLine.match(/^([A-Za-z_][A-Za-z0-9_]*(?:Error|Exception)):\s*(.*)$/);
    if (pyErr) {
      errorType = pyErr[1];
      normalized = `${pyErr[1]}: ${pyErr[2]}`;
    } else {
      normalized = lastLine;
    }
  } else if (lang === 'java') {
    // 匹配 javac：Main.java:8: error: ';' expected
    const javacMatch = raw.match(/\.java:(\d+):\s*error:\s*(.+)/i);
    if (javacMatch) {
      line = line ?? Number(javacMatch[1]);
      errorType = 'JavaCompileError';
      normalized = javacMatch[2].trim();
    } else {
      // 匹配 JVM 运行时异常：Exception in thread "main" java.lang.NullPointerException: ...
      const jvmErr =
        raw.match(/(?:[a-z_][a-z0-9_]*\.)+([A-Z][A-Za-z0-9_]*(?:Exception|Error))(?::\s*([^\r\n]+))?/) ||
        raw.match(/\b([A-Z][A-Za-z0-9_]+(?:Exception|Error))(?::\s*([^\r\n]+))?/);
      if (jvmErr) {
        errorType = jvmErr[1];
        normalized = jvmErr[2] ? `${jvmErr[1]}: ${jvmErr[2]}` : jvmErr[1];
      }
      const jvmLine = raw.match(/\.java:(\d+)\)/);
      if (jvmLine) {
        line = line ?? Number(jvmLine[1]);
      }
    }
  }

  const fingerprintSource = [
    lang,
    path.basename(input.filePath || 'untitled').toLowerCase(),
    String(line ?? 0),
    normalized.toLowerCase().replace(/\s+/g, ' ').slice(0, 160),
  ].join('|');

  const fingerprint = crypto.createHash('sha256').update(fingerprintSource).digest('hex').slice(0, 24);

  return {
    language: lang,
    normalizedMessage: normalized,
    errorType,
    line,
    column,
    fingerprint,
  };
}

/**
 * 本地规则启发式匹配：当未配置 API Key 或模型调用超时时，依然能精准归因到骨架节点并给出兜底新手讲解
 */
export function matchFallbackNodes(language: SupportedLanguage, errorMessage: string): string[] {
  const text = errorMessage.toLowerCase();
  const scored: Array<{ id: string; score: number }> = [];

  for (const node of SKELETON_NODES) {
    let score = 0;
    if (node.language === language) score += 2;
    else if (node.language === 'general') score += 1;
    else continue;

    for (const kw of node.keywords) {
      if (text.includes(kw.toLowerCase())) {
        score += 5;
      }
    }
    if (score >= 5) {
      scored.push({ id: node.id, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  if (scored.length > 0) {
    return scored.slice(0, 2).map((s) => s.id);
  }

  // 语言默认入口节点兜底
  if (language === 'c') return ['c_syntax_types'];
  if (language === 'python') return ['py_indent_syntax'];
  if (language === 'java') return ['java_class_unit'];
  return ['core_machine_literal'];
}

/** 生成本地规则兜底的新手四段式讲解（明确标注未接入大模型或降级兜底） */
export function buildFallbackExplanation(params: {
  language: SupportedLanguage;
  errorMessage: string;
  codeContext: string;
  line: number | null;
  matchedNodeTitles: string[];
  reason: string;
  uiLang?: UiLanguage;
}): NoviceExplanation {
  if (params.uiLang === 'en') {
    return {
      plainTranslation: `An error occurred${params.line ? ` near line ${params.line}` : ''}: ${params.errorMessage}`,
      rootCause: `Computers follow ${params.language.toUpperCase()} syntax and memory rules literally. Related concept: ${params.matchedNodeTitles.join(' / ') || 'Core Syntax'} (Local fallback mode: ${params.reason}).`,
      fixSteps: [
        `Inspect${params.line ? ` line ${params.line} and the line right above it` : ' the reported line'} for missing semicolons, colons, brackets, or mismatched indentation.`,
        'Verify variable spelling, declaration order, and data types before running again.',
        'Configure a DeepSeek / Gemini / Claude / GPT API Key in Model Settings for tailored AI explanations and code diffs.',
      ],
      originalCodeSnippet: params.codeContext.trim().slice(0, 600),
      fixedCodeSnippet: '// Configure an AI model API Key in Model Settings to unlock tailored code diffs.',
      diffSummary: 'Local heuristic fallback active. Add an API Key in Model Settings for full AI diff suggestions.',
      pitfallTip: 'Always check both the reported line and the line immediately above it.',
      isFallback: true,
    };
  }
  const lower = params.errorMessage.toLowerCase();
  let plainTranslation = `程序在${params.line ? `第 ${params.line} 行附近` : '这里'}遇到了报错：${params.errorMessage}`;
  let rootCause = `计算机非常“死板”，只能严格按照 ${params.language.toUpperCase()} 的语法与内存规则执行。当前错误关联的核心知识点是「${params.matchedNodeTitles.join(' / ') || '基础语法边界'}」。`;
  let fixSteps = [
    `先定位到报错提示的${params.line ? `第 ${params.line} 行及其上一行` : '出错位置'}，检查括号、分号、引号或缩进是否成对完整。`,
    '核对用到的变量名是否拼写一致、是否先定义后使用、类型是否匹配。',
    '修改后重新保存或运行验证；同时建议在「模型设置」中配置 DeepSeek/GPT API Key 以获得更细致的定制化新手教学。',
  ];
  let pitfallTip = '看报错先看行号和它的上一行，80% 的语法错误都藏在上一行末尾。';

  if (
    lower.includes("expected ';'") ||
    lower.includes("expected ',' or ';'") ||
    lower.includes("';' expected")
  ) {
    plainTranslation = '编译器在语句结尾找不到分号 `;`，以为下一行代码和上一行粘在一起了。';
    rootCause = '在 C 和 Java 里，分号 `;` 就像中文里的句号，用来告诉编译器“这句话说完了”。少了分号，编译器读到下一行时就会彻底懵掉。';
    fixSteps = [
      `看报错行（第 ${params.line ?? '?'} 行）以及它的紧邻上一行末尾。`,
      '在缺少结束符的语句末尾补上英文半角分号 `;`（注意不要误打成中文全角 `；`）。',
    ];
    pitfallTip = '报 expected `;` 时，真正的漏写位置往往在报错行的上一行末尾！';
  } else if (lower.includes('indentationerror') || lower.includes('unexpected indent')) {
    plainTranslation = 'Python 发现你的代码缩进空格没对齐，分不清这行代码归谁管。';
    rootCause = 'Python 没有花括号 `{}`，全靠行首缩进（通常统一 4 个空格）划分代码块。混用 Tab 和空格，或者多敲/少敲一个空格都会立刻报错。';
    fixSteps = [
      '检查报错行和它上面的 `if / for / def` 行末尾是否写了冒号 `:`。',
      '统一把同级代码对齐到相同的 4 空格缩进，不要混用 Tab 和空格。',
    ];
    pitfallTip = '冒号后面下一行必须缩进 4 格，同级代码必须左对齐。';
  } else if (lower.includes('indexerror') || lower.includes('indexoutofbounds')) {
    plainTranslation = '你试图访问列表/数组里一个根本不存在的位置（下标越界了）。';
    rootCause = '长度为 n 的数组/列表，有效下标范围永远是 `0` 到 `n - 1`（从 0 开始数）。如果你访问下标 `n` 或负数越界，程序就会撞到边界报错。';
    fixSteps = [
      '打印或检查当前列表/数组的长度 `len(arr)` / `arr.length`。',
      '检查循环条件是否把 `<` 误写成了 `<=`，确保下标严格小于长度。',
    ];
    pitfallTip = '长度为 n，最大下标永远是 n-1，循环边界优先写 `< n`。';
  } else if (lower.includes('nullpointerexception') || lower.includes('nonetype')) {
    plainTranslation = '你对着一个“空盒子”（null / None）调用了方法或属性，里面其实什么对象都没有。';
    rootCause = '变量只是指向对象的引用标签；在对象真正创建（`new` 或赋值）之前，标签里装着空值，强行操作它计算机无从下手。';
    fixSteps = [
      `检查第 ${params.line ?? '?'} 行点号 "." 左边的变量是在哪里赋值的。`,
      '在使用前确认对象已正确初始化，或加上空值判断 `if (obj != null)` / `if obj is not None:`。',
    ];
    pitfallTip = '遇到空指针，立刻盯紧报错行点号 `.` 左边的那个变量为什么是空的。';
  } else if (lower.includes('segmentation fault') || lower.includes('pointer')) {
    plainTranslation = '程序碰到了不该碰的内存地址，被操作系统强制终止（段错误）。';
    rootCause = '内存是一排带地址的字节，操作系统只把一小块内存划给你的程序。解引用 NULL 指针、未初始化指针、数组越界或返回局部变量地址都会越过安全围栏。';
    fixSteps = [
      '检查所有指针在解引用 `*p` 之前是否已经指向有效内存（非 NULL、未 free）。',
      '检查 `scanf` 是否漏掉了取地址符 `&`（例如 `scanf("%d", &n)`）。',
      '检查数组访问下标是否超出申请大小。',
    ];
    pitfallTip = 'C 语言段错误三连查：空/野指针、数组越界、`scanf` 漏写 `&`。';
  }

  return {
    plainTranslation,
    rootCause: `${rootCause}（当前为本地规则讲解：${params.reason}）`,
    fixSteps,
    originalCodeSnippet: params.codeContext.trim().slice(0, 600),
    fixedCodeSnippet: '// 配置 DeepSeek / GPT 等大模型 API Key 后，这里将生成针对你当前代码的精确修复参考。',
    diffSummary: '当前使用本地启发式兜底模式，配置模型 API Key 后即可解锁针对上下文的精确代码 Diff 建议。',
    pitfallTip,
    isFallback: true,
  };
}
