import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getMentorHomeDir } from '../config/secretStore.js';
import { SKELETON_EDGES, SKELETON_NODES } from '../graph/skeletons.js';

/** 封装基于 Node.js v24 内置 node:sqlite 的单文件本地数据库 */
export class MentorDatabase {
  public readonly dbPath: string;
  public readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    if (dbPath) {
      this.dbPath = dbPath;
      const parent = path.dirname(dbPath);
      if (dbPath !== ':memory:' && !fs.existsSync(parent)) {
        fs.mkdirSync(parent, { recursive: true });
      }
    } else {
      this.dbPath = path.join(getMentorHomeDir(), 'data.db');
    }

    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
    this.seedSkeletonGraph();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS knowledge_nodes (
        id TEXT PRIMARY KEY,
        language TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        layer INTEGER NOT NULL DEFAULT 0,
        order_hint REAL NOT NULL DEFAULT 0,
        is_custom INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'untouched',
        mistake_count INTEGER NOT NULL DEFAULT 0,
        check_pass_streak INTEGER NOT NULL DEFAULT 0,
        check_fail_count INTEGER NOT NULL DEFAULT 0,
        easiness_factor REAL NOT NULL DEFAULT 2.5,
        interval_days INTEGER NOT NULL DEFAULT 0,
        next_review_at TEXT,
        last_mistake_at TEXT,
        last_checked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS knowledge_edges (
        id TEXT PRIMARY KEY,
        from_id TEXT NOT NULL,
        to_id TEXT NOT NULL,
        relation TEXT NOT NULL DEFAULT '前置依赖',
        is_custom INTEGER NOT NULL DEFAULT 0,
        UNIQUE(from_id, to_id),
        FOREIGN KEY (from_id) REFERENCES knowledge_nodes(id) ON DELETE CASCADE,
        FOREIGN KEY (to_id) REFERENCES knowledge_nodes(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS mistakes (
        id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL UNIQUE,
        language TEXT NOT NULL,
        file_path TEXT NOT NULL,
        line INTEGER,
        error_message TEXT NOT NULL,
        code_context TEXT NOT NULL,
        source TEXT NOT NULL,
        editor TEXT NOT NULL,
        node_ids_json TEXT NOT NULL,
        explanation_json TEXT NOT NULL,
        occurrences INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS review_sessions (
        id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL,
        language TEXT NOT NULL,
        question_type TEXT NOT NULL,
        prompt TEXT NOT NULL,
        code_snippet TEXT NOT NULL,
        options_json TEXT,
        hint TEXT NOT NULL,
        expected_answer TEXT NOT NULL,
        explanation TEXT NOT NULL,
        based_on_mistake_id TEXT,
        user_answer TEXT,
        passed INTEGER,
        score INTEGER,
        feedback TEXT,
        created_at TEXT NOT NULL,
        answered_at TEXT,
        FOREIGN KEY (node_id) REFERENCES knowledge_nodes(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS clean_compiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        language TEXT NOT NULL,
        file_path TEXT NOT NULL,
        editor TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS learning_experiences (
        id TEXT PRIMARY KEY,
        language TEXT NOT NULL,
        node_id TEXT,
        pattern TEXT NOT NULL,
        lesson TEXT NOT NULL,
        teaching_strategy TEXT NOT NULL DEFAULT '',
        hit_count INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_mistakes_updated_at ON mistakes(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_nodes_status ON knowledge_nodes(status);
      CREATE INDEX IF NOT EXISTS idx_review_node ON review_sessions(node_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_experiences_lang ON learning_experiences(language, hit_count DESC);
    `);
  }

  /** 幂等注入预置多语言知识图谱骨架（不会覆盖用户已有的掌握状态和动态节点） */
  private seedSkeletonGraph(): void {
    const now = new Date().toISOString();
    const insertNode = this.db.prepare(`
      INSERT OR IGNORE INTO knowledge_nodes (
        id, language, title, summary, layer, order_hint, is_custom,
        status, mistake_count, check_pass_streak, check_fail_count,
        easiness_factor, interval_days, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 'untouched', 0, 0, 0, 2.5, 0, ?, ?)
    `);

    for (const node of SKELETON_NODES) {
      insertNode.run(
        node.id,
        node.language,
        node.title,
        node.summary,
        node.layer,
        node.orderHint,
        now,
        now,
      );
    }

    const insertEdge = this.db.prepare(`
      INSERT OR IGNORE INTO knowledge_edges (id, from_id, to_id, relation, is_custom)
      VALUES (?, ?, ?, ?, 0)
    `);

    for (const edge of SKELETON_EDGES) {
      const id = `edge:${edge.fromId}->${edge.toId}`;
      insertEdge.run(id, edge.fromId, edge.toId, edge.relation);
    }
  }

  close(): void {
    this.db.close();
  }
}
