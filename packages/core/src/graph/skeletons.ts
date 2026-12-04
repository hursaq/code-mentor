import type { SupportedLanguage } from '@code-mentor/shared';

export interface SkeletonNodeDef {
  id: string;
  language: SupportedLanguage;
  title: string;
  summary: string;
  layer: number;
  orderHint: number;
  /** 本地兜底规则匹配关键词（无 API Key 或快速匹配时使用） */
  keywords: string[];
}

export interface SkeletonEdgeDef {
  fromId: string;
  toId: string;
  relation: string;
}

/**
 * 预置的多语言新手心智模型核心知识图谱骨架（参考图有向因果结构）
 * - C / 底层通识主干：内存 → 栈帧 → 局部生命周期 → 堆 malloc → 链表 → 复杂度 → 数据结构与抽象层
 * - Python 分支：名字 vs 对象 → 可变性陷阱 → 容器代价 → 缩进与作用域 → 异常与空值
 * - Java 分支：类与编译单元 → 基本类型 vs 引用 → 空指针安全 → 面向对象 → 集合与泛型
 */
export const SKELETON_NODES: SkeletonNodeDef[] = [
  // === Layer 0：计算底层基石 ===
  {
    id: 'c_memory',
    language: 'c',
    title: '内存 = 一排带地址的字节',
    summary: '所有变量、指针与对象最终都落在带编号的内存字节格子里，类型决定了每次读多少字节以及怎么解释。',
    layer: 0,
    orderHint: 0,
    keywords: ['segmentation fault', 'segfault', 'address', 'pointer', 'invalid type', 'dereference', 'sizeof'],
  },
  {
    id: 'c_syntax_types',
    language: 'c',
    title: '语句边界与强类型契约',
    summary: 'C 编译器按分号、花括号和显式类型声明理解代码，漏分号、未声明标识符或格式符不匹配会直接拦在编译期。',
    layer: 0,
    orderHint: -1,
    keywords: ['expected \';\'', 'undeclared', 'implicit declaration', 'format', 'printf', 'scanf', 'expected declaration'],
  },

  // === Layer 1：执行模型与值传递 ===
  {
    id: 'c_stack_frame',
    language: 'c',
    title: '函数调用 = 栈帧 = 副本',
    summary: '调用函数时会开辟新栈帧，C 默认按值传递参数——函数里改的是副本，不会影响外部原变量，除非传入地址。',
    layer: 1,
    orderHint: 0,
    keywords: ['too few arguments', 'too many arguments', 'parameter', 'return type', 'stack overflow', 'recursion'],
  },
  {
    id: 'py_indent_syntax',
    language: 'python',
    title: '缩进即代码块：语法边界',
    summary: 'Python 不用花括号，而是用冒号和严格一致的缩进来划分 if、for、def 的管辖范围。',
    layer: 1,
    orderHint: 1,
    keywords: ['indentationerror', 'taberror', 'syntaxerror', 'expected \':\'', 'unexpected indent', 'unindent'],
  },
  {
    id: 'java_class_unit',
    language: 'java',
    title: '类、主方法与编译单元',
    summary: 'Java 源码必须组织在 class 内部，public 类名必须与文件名完全一致，程序从 public static void main 入口启动。',
    layer: 1,
    orderHint: -1,
    keywords: ['class, interface', 'should be declared in a file named', 'cannot find symbol', 'reached end of file', 'illegal start of expression'],
  },

  // === Layer 2：生命周期、引用与作用域 ===
  {
    id: 'c_local_lifetime',
    language: 'c',
    title: '局部数据随返回消失',
    summary: '函数内定义的普通局部变量住在栈上，函数一 return 栈帧就被回收，返回局部变量地址会产生悬空指针。',
    layer: 2,
    orderHint: 0,
    keywords: ['address of local variable', 'dangling', 'uninitialized', 'scope', 'return-local-addr'],
  },
  {
    id: 'c_array_bounds',
    language: 'c',
    title: '数组与指针：越界红线',
    summary: 'C 数组下标从 0 到 n-1 且默认不检查越界，写穿边界会静默破坏相邻内存或引发崩溃。',
    layer: 2,
    orderHint: -1,
    keywords: ['array subscript', 'out of bounds', 'buffer overflow', 'char*', 'string', 'strcpy'],
  },
  {
    id: 'py_name_binding',
    language: 'python',
    title: '名字 vs 对象：绑定不是复制',
    summary: 'Python 的赋值只是把标签贴到对象上，多个变量指向同一可变对象时，一处修改会牵动全局。',
    layer: 2,
    orderHint: 1,
    keywords: ['nameerror', 'unboundlocalerror', 'not defined', 'referenced before assignment', 'copy', 'alias'],
  },
  {
    id: 'java_primitives_refs',
    language: 'java',
    title: '基本类型 vs 引用类型',
    summary: 'int/double 存真实数值，String/数组/对象变量存的是指向堆内存的引用；比较字符串内容要用 equals 而非 ==。',
    layer: 2,
    orderHint: -2,
    keywords: ['incompatible types', 'possible lossy conversion', 'bad operand types', 'string', 'equals'],
  },

  // === Layer 3：堆内存、可变性与空值防御 ===
  {
    id: 'c_heap_malloc',
    language: 'c',
    title: '堆与 malloc：让数据活过函数',
    summary: 'malloc 在堆上手动租用内存，数据不会随函数返回消失，但必须检查 NULL 并在用完后配对 free。',
    layer: 3,
    orderHint: 0,
    keywords: ['malloc', 'calloc', 'realloc', 'free', 'memory leak', 'double free', 'heap'],
  },
  {
    id: 'py_types_mutability',
    language: 'python',
    title: '动态类型与可变性陷阱',
    summary: 'str/tuple 不可变，list/dict 可变；不同类型不能随意相加，且不要把可变对象当作函数默认参数。',
    layer: 3,
    orderHint: 1,
    keywords: ['typeerror', 'valueerror', 'not subscriptable', 'does not support item assignment', 'unhashable', 'concatenate'],
  },
  {
    id: 'java_null_safety',
    language: 'java',
    title: '空引用（NullPointerException）防御',
    summary: '引用变量值为 null 表示它还没指向任何对象，此时调用它的任何方法或字段都会触发 NullPointerException。',
    layer: 3,
    orderHint: -1,
    keywords: ['nullpointerexception', 'null', 'might not have been initialized'],
  },

  // === Layer 4：组合结构与容器 ===
  {
    id: 'c_linked_struct',
    language: 'c',
    title: '链表 = 结构体里存地址',
    summary: '结构体把相关字段打包，再通过指针把离散的堆节点串成链表；操作指针顺序错一步就会断链或成环。',
    layer: 4,
    orderHint: 0,
    keywords: ['struct', '->', 'member reference', 'incomplete type', 'linked list', 'node'],
  },
  {
    id: 'py_containers',
    language: 'python',
    title: 'Python 的容器与它藏掉的代价',
    summary: 'list 索引越界报 IndexError，dict 查无此键报 KeyError；同时 list 头部插入和线性查找背后暗藏 O(n) 成本。',
    layer: 4,
    orderHint: 1,
    keywords: ['indexerror', 'keyerror', 'attributeerror', 'list index out of range', 'dictionary'],
  },
  {
    id: 'java_oop_collections',
    language: 'java',
    title: '面向对象、泛型与集合边界',
    summary: '方法重写、访问修饰符（private/public）、泛型类型擦除及 ArrayList 越界是 Java 新手最常踩的结构坑。',
    layer: 4,
    orderHint: -1,
    keywords: ['indexoutofboundsexception', 'arrayindexoutofboundsexception', 'non-static', 'private access', 'override', 'generic', 'classcastexception'],
  },

  // === Layer 5：复杂度与工程边界（跨语言统一视角） ===
  {
    id: 'core_complexity',
    language: 'general',
    title: '数操作次数：复杂度有物理意义',
    summary: '机器每秒只做有限次操作，嵌套循环、低效递归或死循环决定程序是毫秒完成还是超时卡死。',
    layer: 5,
    orderHint: 0,
    keywords: ['recursionerror', 'timeout', 'infinite loop', 'time limit', 'zerodivisionerror', 'arithmeticexception'],
  },
  {
    id: 'core_machine_literal',
    language: 'general',
    title: '计算机不猜你的意思：边界与异常',
    summary: '程序严格执行你写下的每一条指令而非你脑中想的意图：除零、文件不存在、边界条件遗漏都必须显式处理。',
    layer: 6,
    orderHint: -1,
    keywords: ['filenotfounderror', 'ioexception', 'exception', 'import', 'modulenotfounderror', 'assertionerror'],
  },
  {
    id: 'core_predict_verify',
    language: 'general',
    title: '理解 = 能预测；学习 = 预测 → 验证',
    summary: '真正掌握一个知识点，意味着改代码前就能推演出内存状态和输出结果，并通过小测验与运行结果验证假设。',
    layer: 6,
    orderHint: 1,
    keywords: ['logic', 'wrong answer', 'output'],
  },
];

/** 有向依赖边（fromId -> toId：前置概念 -> 后继概念） */
export const SKELETON_EDGES: SkeletonEdgeDef[] = [
  // C 主干链路
  { fromId: 'c_memory', toId: 'c_stack_frame', relation: '前置依赖' },
  { fromId: 'c_syntax_types', toId: 'c_stack_frame', relation: '前置依赖' },
  { fromId: 'c_stack_frame', toId: 'c_local_lifetime', relation: '导致' },
  { fromId: 'c_memory', toId: 'c_array_bounds', relation: '底层原理' },
  { fromId: 'c_local_lifetime', toId: 'c_heap_malloc', relation: '引出' },
  { fromId: 'c_heap_malloc', toId: 'c_linked_struct', relation: '支撑' },
  { fromId: 'c_array_bounds', toId: 'core_complexity', relation: '影响代价' },
  { fromId: 'c_linked_struct', toId: 'core_complexity', relation: '引出分析' },

  // Python 链路（与底层内存直连呼应参考图）
  { fromId: 'c_memory', toId: 'py_name_binding', relation: '跨语言映射' },
  { fromId: 'py_indent_syntax', toId: 'py_name_binding', relation: '前置依赖' },
  { fromId: 'py_name_binding', toId: 'py_types_mutability', relation: '导致' },
  { fromId: 'py_types_mutability', toId: 'py_containers', relation: '支撑' },
  { fromId: 'py_containers', toId: 'core_complexity', relation: '隐藏代价' },

  // Java 链路
  { fromId: 'c_memory', toId: 'java_primitives_refs', relation: '跨语言映射' },
  { fromId: 'java_class_unit', toId: 'java_primitives_refs', relation: '前置依赖' },
  { fromId: 'java_primitives_refs', toId: 'java_null_safety', relation: '导致' },
  { fromId: 'java_null_safety', toId: 'java_oop_collections', relation: '前置依赖' },
  { fromId: 'java_oop_collections', toId: 'core_complexity', relation: '影响代价' },

  // 终局认知收敛
  { fromId: 'core_complexity', toId: 'core_machine_literal', relation: '工程约束' },
  { fromId: 'core_complexity', toId: 'core_predict_verify', relation: '验证闭环' },
  { fromId: 'core_machine_literal', toId: 'core_predict_verify', relation: '学习方法' },
];
