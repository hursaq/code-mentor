import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CORE_HOST,
  DEFAULT_CORE_PORT,
  MENTOR_TOKEN_HEADER,
  type AnalyzeErrorRequest,
  type CleanCompileRequest,
  type FollowUpRequest,
  type HealthResponse,
  type MentorSSEEvent,
  type ReviewQuestionType,
  type SaveModelPresetRequest,
  type SubmitReviewRequest,
  type SupportedLanguage,
  type UiLanguage,
} from '@code-mentor/shared';
import { SecretStore } from './config/secretStore.js';
import { MentorDatabase } from './db/database.js';
import { MentorRepository } from './db/repositories.js';
import { GraphService } from './graph/graphService.js';
import { OpenAICompatClient } from './llm/openaiClient.js';
import { ReviewService } from './review/reviewService.js';

export interface CoreServerOptions {
  host?: string;
  port?: number;
  homeDir?: string;
  dbPath?: string;
  webDistDir?: string;
}

export interface RunningCoreServer {
  host: string;
  port: number;
  url: string;
  authToken: string;
  server: http.Server;
  secretStore: SecretStore;
  database: MentorDatabase;
  repo: MentorRepository;
  graphService: GraphService;
  reviewService: ReviewService;
  close: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function resolveDefaultWebDistDir(): string {
  const envWeb = process.env.CODE_MENTOR_WEB_DIR?.trim();
  if (envWeb && fs.existsSync(path.join(envWeb, 'index.html'))) {
    return envWeb;
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, '../web'),
    path.resolve(currentDir, '../media/web'),
    path.resolve(currentDir, '../../web/dist'),
    path.resolve(currentDir, '../../../web/dist'),
    path.resolve(process.cwd(), 'packages/web/dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return candidates[0];
}

function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const maxBytes = 2 * 1024 * 1024;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({} as T);
        return;
      }
      try {
        resolve(JSON.parse(raw) as T);
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/** 启动 CodeMentor 本地核心 HTTP + SSE 服务 */
export async function startCoreServer(
  options: CoreServerOptions = {},
): Promise<RunningCoreServer> {
  const host = options.host || DEFAULT_CORE_HOST;
  const requestedPort = options.port ?? DEFAULT_CORE_PORT;
  const secretStore = new SecretStore(options.homeDir);
  const database = new MentorDatabase(
    options.dbPath || (options.homeDir ? path.join(options.homeDir, 'data.db') : undefined),
  );
  const repo = new MentorRepository(database);
  const llmClient = new OpenAICompatClient();
  const graphService = new GraphService(repo, secretStore, llmClient);
  const reviewService = new ReviewService(repo, secretStore, llmClient);
  const webDistDir = options.webDistDir || resolveDefaultWebDistDir();
  const authToken = secretStore.getAuthToken();

  const sseClients = new Set<http.ServerResponse>();

  const broadcast = (event: MentorSSEEvent) => {
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(data);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const applyCors = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const origin = req.headers.origin;
    if (
      origin &&
      (origin.startsWith('vscode-webview://') ||
        origin.startsWith('http://127.0.0.1:') ||
        origin.startsWith('http://localhost:'))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', `Content-Type, ${MENTOR_TOKEN_HEADER}`);
    }
  };

  const isAuthorized = (req: http.IncomingMessage, url: URL): boolean => {
    const headerToken = req.headers[MENTOR_TOKEN_HEADER];
    if (typeof headerToken === 'string' && headerToken === authToken) {
      return true;
    }
    const queryToken = url.searchParams.get('token');
    if (queryToken && queryToken === authToken) {
      return true;
    }
    return false;
  };

  const server = http.createServer(async (req, res) => {
    applyCors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || `${host}:${requestedPort}`}`);
    const pathname = url.pathname;

    try {
      // 健康检查接口（公开最小非敏感信息，供插件与 CLI 探测服务是否已运行）
      if (req.method === 'GET' && pathname === '/api/health') {
        const active = secretStore.getActivePreset();
        const payload: HealthResponse = {
          ok: true,
          version: '0.1.0',
          dbPath: database.dbPath,
          hasActiveModel: llmClient.canCall(active),
          activeModelName: active?.name ?? null,
        };
        sendJson(res, 200, payload);
        return;
      }

      // 所有 /api/* 业务接口均强制校验本机安全 Token
      if (pathname.startsWith('/api/')) {
        if (!isAuthorized(req, url)) {
          sendJson(res, 401, { error: '未授权访问：缺少或无效的 X-Mentor-Token' });
          return;
        }

        // SSE 实时推送流
        if (req.method === 'GET' && pathname === '/api/events') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          sseClients.add(res);
          const hello: MentorSSEEvent = {
            type: 'connected',
            timestamp: new Date().toISOString(),
            message: '已连接到 CodeMentor 本地实时引擎',
          };
          res.write(`data: ${JSON.stringify(hello)}\n\n`);
          req.on('close', () => {
            sseClients.delete(res);
          });
          return;
        }

        // 1. 知识图谱快照
        if (req.method === 'GET' && pathname === '/api/graph') {
          const langParam = url.searchParams.get('language') as SupportedLanguage | null;
          const language =
            langParam && ['c', 'python', 'java', 'general'].includes(langParam)
              ? langParam
              : undefined;
          sendJson(res, 200, graphService.getGraphSnapshot(language));
          return;
        }

        // 2. 知识节点详情（含前后依赖与关联历史错题）
        const nodeDetailMatch = pathname.match(/^\/api\/graph\/nodes\/([^/]+)$/);
        if (req.method === 'GET' && nodeDetailMatch) {
          const detail = graphService.getNodeDetail(decodeURIComponent(nodeDetailMatch[1]));
          if (!detail) {
            sendJson(res, 404, { error: '未找到指定知识节点' });
            return;
          }
          sendJson(res, 200, detail);
          return;
        }

        // 3. 上报并分析代码错误
        if (req.method === 'POST' && pathname === '/api/errors/analyze') {
          const body = await readJsonBody<AnalyzeErrorRequest>(req);
          if (!body.errorMessage?.trim()) {
            sendJson(res, 400, { error: 'errorMessage 不能为空' });
            return;
          }
          const result = await graphService.analyzeMistake({
            language: body.language || 'general',
            filePath: body.filePath || 'untitled',
            line: body.line,
            column: body.column,
            errorMessage: body.errorMessage,
            codeContext: body.codeContext || '',
            source: body.source || 'manual',
            editor: body.editor || 'web',
            uiLang: body.uiLang,
            forceRefresh: body.forceRefresh,
          });
          broadcast({
            type: 'mistake_analyzed',
            timestamp: new Date().toISOString(),
            mistake: result.mistake,
            graph: result.graph,
          });
          sendJson(res, 200, result);
          return;
        }

        // 4. 上报无错编译/运行（用于自动晋升巩固中节点为已掌握）
        if (req.method === 'POST' && pathname === '/api/errors/clean-compile') {
          const body = await readJsonBody<CleanCompileRequest>(req);
          const promotedIds = repo.recordCleanCompile(
            body.language || 'general',
            body.filePath || 'untitled',
            body.editor || 'cli',
          );
          const graph = graphService.getGraphSnapshot();
          if (promotedIds.length > 0) {
            broadcast({
              type: 'graph_updated',
              timestamp: new Date().toISOString(),
              graph,
            });
          }
          sendJson(res, 200, { promotedIds, graph });
          return;
        }

        // 5. 历史错题列表
        if (req.method === 'GET' && pathname === '/api/mistakes') {
          const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 50)));
          const langParam = url.searchParams.get('language') as SupportedLanguage | null;
          const language =
            langParam && ['c', 'python', 'java', 'general'].includes(langParam)
              ? langParam
              : undefined;
          sendJson(res, 200, { mistakes: repo.listMistakes(limit, language) });
          return;
        }

        // 5.5 自我进化个人经验库
        if (req.method === 'GET' && pathname === '/api/experiences') {
          const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 30)));
          const langParam = url.searchParams.get('language') as SupportedLanguage | null;
          const language =
            langParam && ['c', 'python', 'java', 'general'].includes(langParam)
              ? langParam
              : undefined;
          sendJson(res, 200, { experiences: repo.listExperiences(limit, language) });
          return;
        }

        // 6. 错题/知识点新手追问
        if (req.method === 'POST' && pathname === '/api/followup') {
          const body = await readJsonBody<FollowUpRequest>(req);
          if (!body.question?.trim()) {
            sendJson(res, 400, { error: '追问内容不能为空' });
            return;
          }
          const reply = await graphService.followUp(body);
          sendJson(res, 200, reply);
          return;
        }

        // 7. 易错点复习队列
        if (req.method === 'GET' && pathname === '/api/review/queue') {
          const langParam = url.searchParams.get('language') as SupportedLanguage | null;
          const language =
            langParam && ['c', 'python', 'java', 'general'].includes(langParam)
              ? langParam
              : undefined;
          sendJson(res, 200, { queue: reviewService.getReviewQueue(language) });
          return;
        }

        // 8. 生成微测验题（Check）
        if (req.method === 'POST' && pathname === '/api/review/generate') {
          const body = await readJsonBody<{
            nodeId?: string;
            language?: SupportedLanguage;
            preferredType?: ReviewQuestionType;
            uiLang?: UiLanguage;
          }>(req);
          const question = await reviewService.generateReviewQuestion(body);
          sendJson(res, 200, { question });
          return;
        }

        // 9. 提交微测验作答并更新图谱状态
        if (req.method === 'POST' && pathname === '/api/review/submit') {
          const body = await readJsonBody<SubmitReviewRequest>(req);
          if (!body.questionId) {
            sendJson(res, 400, { error: '缺少 questionId' });
            return;
          }
          const result = await reviewService.submitAnswer(
            body.questionId,
            body.answer || '',
            body.uiLang,
          );
          const graph = graphService.getGraphSnapshot();
          const queue = reviewService.getReviewQueue();
          broadcast({
            type: 'review_updated',
            timestamp: new Date().toISOString(),
            queue,
            graph,
          });
          sendJson(res, 200, { result, graph, queue });
          return;
        }

        // 10. 模型预设管理（仅返回脱敏信息）
        if (req.method === 'GET' && pathname === '/api/models') {
          sendJson(res, 200, { presets: secretStore.listPublicPresets() });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/models') {
          const body = await readJsonBody<SaveModelPresetRequest>(req);
          if (!body.baseUrl?.trim() || !body.model?.trim()) {
            sendJson(res, 400, { error: 'baseUrl 和 model 不能为空' });
            return;
          }
          const saved = secretStore.savePreset(body);
          sendJson(res, 200, { preset: saved, presets: secretStore.listPublicPresets() });
          return;
        }

        // VS Code SecretStorage 内存注入接口（不重复落明文）
        if (req.method === 'POST' && pathname === '/api/models/runtime-key') {
          const body = await readJsonBody<{ presetId?: string; apiKey: string }>(req);
          const targetId = body.presetId || secretStore.getActivePreset()?.id || 'deepseek-chat';
          secretStore.setRuntimeApiKey(targetId, body.apiKey || '');
          sendJson(res, 200, { ok: true, presets: secretStore.listPublicPresets() });
          return;
        }

        const activateMatch = pathname.match(/^\/api\/models\/([^/]+)\/activate$/);
        if (req.method === 'POST' && activateMatch) {
          const activated = secretStore.activatePreset(decodeURIComponent(activateMatch[1]));
          if (!activated) {
            sendJson(res, 404, { error: '模型预设不存在' });
            return;
          }
          sendJson(res, 200, { preset: activated, presets: secretStore.listPublicPresets() });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/models/test') {
          const active = secretStore.getActivePreset();
          if (!active) {
            sendJson(res, 400, { ok: false, message: '没有可用的模型预设' });
            return;
          }
          const testRes = await llmClient.testConnection(active);
          sendJson(res, 200, testRes);
          return;
        }

        const deleteModelMatch = pathname.match(/^\/api\/models\/([^/]+)$/);
        if (req.method === 'DELETE' && deleteModelMatch) {
          const removed = secretStore.deletePreset(decodeURIComponent(deleteModelMatch[1]));
          if (!removed) {
            sendJson(res, 400, { error: '无法删除最后一个或不存在的预设' });
            return;
          }
          sendJson(res, 200, { ok: true, presets: secretStore.listPublicPresets() });
          return;
        }

        // 11. 导出学习记忆备份（JSON / Markdown）
        if (req.method === 'GET' && pathname === '/api/export/json') {
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="code-mentor-backup.json"',
          });
          res.end(JSON.stringify(repo.exportBackupJson(), null, 2));
          return;
        }

        if (req.method === 'GET' && pathname === '/api/export/markdown') {
          res.writeHead(200, {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Content-Disposition': 'attachment; filename="code-mentor-notes.md"',
          });
          res.end(repo.exportMarkdownNotes());
          return;
        }

        sendJson(res, 404, { error: `未知 API 路由: ${pathname}` });
        return;
      }

      // 托管统一交互式 Web 看板静态资源（仅对 index.html 安全注入同源运行时 Token）
      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
      const fullPath = path.join(webDistDir, safePath);

      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const ext = path.extname(fullPath).toLowerCase();
        const mime = MIME_TYPES[ext] || 'application/octet-stream';
        if (ext === '.html') {
          let html = fs.readFileSync(fullPath, 'utf8');
          const bootScript = `<script>window.__MENTOR_BOOT__=${JSON.stringify({
            apiBase: '',
            token: authToken,
          })};</script>`;
          html = html.replace('</head>', `${bootScript}\n</head>`);
          res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
          res.end(html);
          return;
        }
        res.writeHead(200, { 'Content-Type': mime });
        fs.createReadStream(fullPath).pipe(res);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('CodeMentor Web 看板资源尚未构建，请先运行 npm run build:web');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  const baseUrl = `http://${host}:${actualPort}`;

  return {
    host,
    port: actualPort,
    url: baseUrl,
    authToken,
    server,
    secretStore,
    database,
    repo,
    graphService,
    reviewService,
    close: async () => {
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      database.close();
    },
  };
}
