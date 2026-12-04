import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { MENTOR_TOKEN_HEADER } from '@code-mentor/shared';
import {
  parseCompilerOrRuntimeError,
  startCoreServer,
  type RunningCoreServer,
} from '../index.js';

/** 启动本地 Mock OpenAI 兼容服务器，验证 Prompt 注入与自我进化闭环 */
async function startMockOpenAIServer() {
  const receivedPrompts: string[] = [];
  let callIndex = 0;

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      messages: Array<{ role: string; content: string }>;
    };
    const fullPrompt = body.messages.map((m) => m.content).join('\n');
    receivedPrompts.push(fullPrompt);
    callIndex++;

    let content = '';
    if (fullPrompt.includes('复习检验出题官')) {
      content = JSON.stringify({
        type: 'find_bug',
        prompt: '请找出这段 C 代码里导致段错误的语句：',
        codeSnippet: '1: int x;\n2: scanf("%d", x);',
        options: [
          { key: 'A', label: '第 1 行不能声明 int' },
          { key: 'B', label: '第 2 行 scanf 缺少取地址符 &' },
          { key: 'C', label: '第 2 行应该用 %s' },
          { key: 'D', label: '完全没有问题' },
        ],
        expectedAnswer: 'B',
        hint: '想想 scanf 需要值还是内存地址？',
        explanation: 'scanf 必须传入变量地址 &x 才能把输入写进对应内存格子。',
      });
    } else if (callIndex === 1) {
      content = JSON.stringify({
        plainTranslation: 'scanf 需要变量的内存门牌号，但你把变量值本身传进去了。',
        rootCause: '内存是一排带地址的字节，scanf 必须通过 &x 拿到地址才能修改 x。',
        fixSteps: ['找到 scanf 调用行', '在变量名前补上取地址符 &'],
        originalCodeSnippet: 'scanf("%d", n);',
        fixedCodeSnippet: 'scanf("%d", &n);',
        diffSummary: '为 n 补上取地址符 &。',
        pitfallTip: '看到 scanf，先摸一遍每个普通变量前面有没有 &！',
        isRecurrent: false,
        evolutionNote: '首次记录 scanf 取地址易错点，已沉淀至个人经验库。',
        evolvedExperience: {
          pattern: 'scanf 遗漏取地址符 &',
          lesson: 'scanf 普通变量参数必须加 & 传地址，否则访问非法内存。',
          teachingStrategy: '若再次复发，用“寄快递必须写门牌号而非箱子里的东西”做比喻强化记忆。',
        },
        matchedNodeIds: ['c_memory'],
        newNodes: [
          {
            id: 'custom_c_scanf_addr',
            title: 'scanf 与取地址符 &',
            summary: 'scanf 需要通过 & 获取变量地址才能把用户输入写入内存。',
            layer: 1,
            parentNodeId: 'c_memory',
            relation: '直接应用',
          },
        ],
      });
    } else {
      content = JSON.stringify({
        plainTranslation: '这是你再次踩中 scanf 漏写取地址符 & 的老毛病！',
        rootCause: '换个生活比喻：寄快递必须写门牌号（&x），而不是把屋子里的空箱子（x）递给快递员。',
        fixSteps: ['检查 scanf 参数列表', '确认每个基本类型变量前都有 &'],
        originalCodeSnippet: 'scanf("%d", age);',
        fixedCodeSnippet: 'scanf("%d", &age);',
        diffSummary: '在 age 前补上 &。',
        pitfallTip: 'scanf 找门牌号，普通变量必带 &。',
        isRecurrent: true,
        evolutionNote: '识别到与上次相同的「scanf 遗漏取地址符 &」经验，本次升级采用快递门牌号比喻。',
        evolvedExperience: {
          pattern: 'scanf 遗漏取地址符 &',
          lesson: '写完 scanf 立刻逐个核对参数前缀 &（数组名本身已是地址除外）。',
          teachingStrategy: '进入微测验连续两次检验通过前保持高优先级提醒。',
        },
        matchedNodeIds: ['c_memory', 'custom_c_scanf_addr'],
        newNodes: [],
      });
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [{ message: { content } }],
      }),
    );
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    receivedPrompts,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('CodeMentor Core 端到端闭环验证', () => {
  let tmpHome: string;
  let core: RunningCoreServer;
  let mockLLM: Awaited<ReturnType<typeof startMockOpenAIServer>>;

  before(async () => {
    process.env.CODE_MENTOR_DISABLE_DPAPI = '1';
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-test-'));
    mockLLM = await startMockOpenAIServer();
    core = await startCoreServer({
      host: '127.0.0.1',
      port: 0,
      homeDir: tmpHome,
    });
  });

  after(async () => {
    await core.close();
    await mockLLM.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  });

  const apiFetch = (pathname: string, init: RequestInit = {}) =>
    fetch(`${core.url}${pathname}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        [MENTOR_TOKEN_HEADER]: core.authToken,
        ...(init.headers as Record<string, string> | undefined),
      },
    });

  it('1. 鉴权红线：未携带 X-Mentor-Token 访问业务接口应被拒绝（401）', async () => {
    const res = await fetch(`${core.url}/api/graph`);
    assert.equal(res.status, 401);
  });

  it('2. 错误解析器应准确识别 C / Python / Java 报错行号与类型', () => {
    const cParsed = parseCompilerOrRuntimeError({
      language: 'c',
      filePath: 'demo.c',
      errorMessage: "demo.c:12:5: error: expected ';' before 'return'",
    });
    assert.equal(cParsed.line, 12);
    assert.equal(cParsed.errorType, 'CCompileError');

    const pyParsed = parseCompilerOrRuntimeError({
      language: 'python',
      filePath: 'app.py',
      errorMessage: 'Traceback (most recent call last):\n  File "app.py", line 7, in <module>\nIndexError: list index out of range',
    });
    assert.equal(pyParsed.line, 7);
    assert.equal(pyParsed.errorType, 'IndexError');

    const javaParsed = parseCompilerOrRuntimeError({
      language: 'java',
      filePath: 'Main.java',
      errorMessage: 'Exception in thread "main" java.lang.NullPointerException: Cannot invoke "String.length()" (Main.java:15)',
    });
    assert.equal(javaParsed.line, 15);
    assert.equal(javaParsed.errorType, 'NullPointerException');
  });

  it('3. 模型配置安全脱敏：保存 Key 后接口绝不返回明文 Key', async () => {
    const secretKey = 'sk-test-super-secret-99887766';
    const saveRes = await apiFetch('/api/models', {
      method: 'POST',
      body: JSON.stringify({
        id: 'mock-openai',
        name: 'Mock 测试模型',
        baseUrl: mockLLM.baseUrl,
        model: 'mock-gpt',
        apiKey: secretKey,
        isActive: true,
      }),
    });
    assert.equal(saveRes.status, 200);
    const rawBody = await saveRes.text();
    assert.equal(rawBody.includes(secretKey), false, '响应中绝不能泄露明文 API Key');
    const parsed = JSON.parse(rawBody) as { preset: { hasApiKey: boolean; apiKeyMask: string } };
    assert.equal(parsed.preset.hasApiKey, true);
    assert.ok(parsed.preset.apiKeyMask.includes('****'));
  });

  it('4. 错题分析 + 图谱动态生长 + 自我进化经验复用闭环', async () => {
    // 第一次出错：动态扩展 custom_c_scanf_addr 节点并写入经验库
    const res1 = await apiFetch('/api/errors/analyze', {
      method: 'POST',
      body: JSON.stringify({
        language: 'c',
        filePath: 'test1.c',
        line: 4,
        errorMessage: 'Segmentation fault',
        codeContext: 'int n;\nscanf("%d", n);',
        source: 'runtime',
        editor: 'cli',
      }),
    });
    assert.equal(res1.status, 200);
    const data1 = (await res1.json()) as {
      mistake: { nodeIds: string[]; explanation: { isRecurrent?: boolean } };
      graph: { nodes: Array<{ id: string; status: string; isFocus: boolean }> };
    };
    assert.ok(data1.mistake.nodeIds.includes('custom_c_scanf_addr'));
    const customNode = data1.graph.nodes.find((n) => n.id === 'custom_c_scanf_addr');
    assert.ok(customNode, 'AI 动态生成的新知识点节点应出现在知识图谱中');
    assert.equal(customNode.status, 'weak');

    // 验证经验库已沉淀第 1 条经验
    const expRes1 = await apiFetch('/api/experiences?language=c');
    const expData1 = (await expRes1.json()) as {
      experiences: Array<{ pattern: string; hitCount: number }>;
    };
    assert.ok(expData1.experiences.length >= 1);
    assert.equal(expData1.experiences[0].pattern, 'scanf 遗漏取地址符 &');

    // 第二次遇到类似错题：验证 Prompt 真正注入了上次沉淀的经验并触发复发预警
    const res2 = await apiFetch('/api/errors/analyze', {
      method: 'POST',
      body: JSON.stringify({
        language: 'c',
        filePath: 'test2.c',
        line: 8,
        errorMessage: 'Segmentation fault',
        codeContext: 'int age;\nscanf("%d", age);',
        source: 'runtime',
        editor: 'vscode',
      }),
    });
    assert.equal(res2.status, 200);
    const data2 = (await res2.json()) as {
      mistake: { explanation: { isRecurrent?: boolean; evolutionNote?: string } };
    };
    assert.equal(data2.mistake.explanation.isRecurrent, true);
    assert.ok(
      mockLLM.receivedPrompts[1].includes('scanf 遗漏取地址符 &'),
      '下一次纠错的 Prompt 必须自动注入上次沉淀的个人经验！',
    );

    const expRes2 = await apiFetch('/api/experiences?language=c');
    const expData2 = (await expRes2.json()) as {
      experiences: Array<{ hitCount: number }>;
    };
    assert.equal(expData2.experiences[0].hitCount, 2, '复发后经验命中次数应自增强化');
  });

  it('5. 微测验（Check）驱动状态跃迁：weak -> reviewing -> mastered 与数据导出', async () => {
    // 第一次答对：weak -> reviewing
    const q1Res = await apiFetch('/api/review/generate', {
      method: 'POST',
      body: JSON.stringify({ nodeId: 'c_memory' }),
    });
    assert.equal(q1Res.status, 200);
    const { question: q1 } = (await q1Res.json()) as { question: { id: string } };

    const s1Res = await apiFetch('/api/review/submit', {
      method: 'POST',
      body: JSON.stringify({ questionId: q1.id, answer: 'B' }),
    });
    const s1 = (await s1Res.json()) as { result: { passed: boolean; newStatus: string } };
    assert.equal(s1.result.passed, true);
    assert.equal(s1.result.newStatus, 'reviewing');

    // 第二次连续答对：reviewing -> mastered
    const q2Res = await apiFetch('/api/review/generate', {
      method: 'POST',
      body: JSON.stringify({ nodeId: 'c_memory' }),
    });
    const { question: q2 } = (await q2Res.json()) as { question: { id: string } };
    const s2Res = await apiFetch('/api/review/submit', {
      method: 'POST',
      body: JSON.stringify({ questionId: q2.id, answer: 'B' }),
    });
    const s2 = (await s2Res.json()) as { result: { passed: boolean; newStatus: string } };
    assert.equal(s2.result.passed, true);
    assert.equal(s2.result.newStatus, 'mastered');

    // 验证 JSON 与 Markdown 导出可用
    const mdRes = await apiFetch('/api/export/markdown');
    assert.equal(mdRes.status, 200);
    const mdText = await mdRes.text();
    assert.ok(mdText.includes('CodeMentor'));
  });

  it('6. 多模型原生协议（Google Gemini / Anthropic Claude）与内置 7 大预设实测', async () => {
    const modelsRes = await apiFetch('/api/models');
    const modelsData = (await modelsRes.json()) as {
      presets: Array<{ id: string; provider: string }>;
    };
    const ids = new Set(modelsData.presets.map((p) => p.id));
    for (const expectedId of [
      'deepseek-chat',
      'google-gemini',
      'anthropic-claude',
      'qwen-dashscope',
      'kimi-moonshot',
      'openai-gpt',
      'ollama-local',
    ]) {
      assert.ok(ids.has(expectedId), `应内置主流模型预设: ${expectedId}`);
    }

    // 启动本地 Mock Gemini + Claude 原生协议端点
    let geminiHeaderKey = '';
    let claudeHeaderKey = '';
    let claudeVersion = '';
    const multiServer = http.createServer(async (req, res) => {
      if (req.url?.includes(':generateContent')) {
        geminiHeaderKey = String(req.headers['x-goog-api-key'] || '');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'OK from Gemini' }] } }],
          }),
        );
        return;
      }
      if (req.url?.endsWith('/messages')) {
        claudeHeaderKey = String(req.headers['x-api-key'] || '');
        claudeVersion = String(req.headers['anthropic-version'] || '');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            content: [{ type: 'text', text: 'OK from Claude' }],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => multiServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = multiServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      // 验证 Gemini 原生协议（x-goog-api-key 走请求头而非 URL）
      await apiFetch('/api/models', {
        method: 'POST',
        body: JSON.stringify({
          id: 'test-gemini',
          name: 'Test Gemini',
          provider: 'gemini',
          baseUrl: `http://127.0.0.1:${port}/v1beta`,
          model: 'gemini-2.5-flash',
          apiKey: 'AIza-mock-gemini-key',
          isActive: true,
        }),
      });
      const gTest = (await (await apiFetch('/api/models/test', { method: 'POST' })).json()) as {
        ok: boolean;
        message: string;
      };
      assert.equal(gTest.ok, true);
      assert.equal(geminiHeaderKey, 'AIza-mock-gemini-key');

      // 验证 Claude 原生协议（x-api-key + anthropic-version）
      await apiFetch('/api/models', {
        method: 'POST',
        body: JSON.stringify({
          id: 'test-claude',
          name: 'Test Claude',
          provider: 'anthropic',
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: 'claude-sonnet-4-20250514',
          apiKey: 'sk-ant-mock-claude-key',
          isActive: true,
        }),
      });
      const cTest = (await (await apiFetch('/api/models/test', { method: 'POST' })).json()) as {
        ok: boolean;
        message: string;
      };
      assert.equal(cTest.ok, true);
      assert.equal(claudeHeaderKey, 'sk-ant-mock-claude-key');
      assert.equal(claudeVersion, '2023-06-01');
    } finally {
      await new Promise<void>((resolve) => multiServer.close(() => resolve()));
    }
  });

  it('7. 英文模式（uiLang=en）应返回英文新手讲解提示', async () => {
    // 切换到一个无 Key 的预设触发英文兜底讲解
    await apiFetch('/api/models/deepseek-chat/activate', { method: 'POST' });
    const res = await apiFetch('/api/errors/analyze', {
      method: 'POST',
      body: JSON.stringify({
        language: 'python',
        filePath: 'en_demo.py',
        line: 3,
        errorMessage: 'IndexError: list index out of range',
        codeContext: 'a = [1, 2]\nprint(a[5])',
        source: 'runtime',
        editor: 'web',
        uiLang: 'en',
        forceRefresh: true,
      }),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      mistake: { explanation: { plainTranslation: string } };
    };
    assert.ok(data.mistake.explanation.plainTranslation.includes('An error occurred'));
  });
});
