import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CORE_HOST, DEFAULT_CORE_PORT } from '@code-mentor/shared';
import { startCoreServer } from './server.js';

export { startCoreServer, type CoreServerOptions, type RunningCoreServer } from './server.js';
export { SecretStore, getMentorHomeDir, maskApiKey } from './config/secretStore.js';
export { MentorDatabase } from './db/database.js';
export { MentorRepository } from './db/repositories.js';
export { GraphService } from './graph/graphService.js';
export { ReviewService } from './review/reviewService.js';
export { OpenAICompatClient, extractJsonPayload } from './llm/openaiClient.js';
export {
  detectLanguageFromPath,
  parseCompilerOrRuntimeError,
  matchFallbackNodes,
} from './analyzers/errorParser.js';

const isDirectEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  const host = process.env.CODE_MENTOR_HOST || DEFAULT_CORE_HOST;
  const port = Number(process.env.CODE_MENTOR_PORT || DEFAULT_CORE_PORT);
  startCoreServer({ host, port })
    .then((running) => {
      console.log(`[CodeMentor Core] 已启动：${running.url}`);
      console.log(`[CodeMentor Core] 本地数据库：${running.database.dbPath}`);
      const shutdown = async () => {
        await running.close();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('[CodeMentor Core] 启动失败：', err);
      process.exit(1);
    });
}
