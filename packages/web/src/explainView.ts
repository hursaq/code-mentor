import type {
  KnowledgeNode,
  MistakeRecord,
  SupportedLanguage,
} from '@code-mentor/shared';
import type { MentorApiClient } from './api.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class ExplainView {
  private mistakes: MistakeRecord[] = [];
  private selectedId: string | null = null;
  private showManualForm = false;
  private chatLogs = new Map<string, Array<{ role: 'user' | 'assistant'; content: string }>>();

  constructor(
    private readonly listEl: HTMLElement,
    private readonly detailEl: HTMLElement,
    private readonly api: MentorApiClient,
    private readonly hooks: {
      getNodeById: (id: string) => KnowledgeNode | undefined;
      onJumpToNode: (nodeId: string) => void;
      onStartNodeReview: (nodeId: string) => void;
      onAnalyzed: (mistake: MistakeRecord) => void;
      notify: (msg: string) => void;
    },
  ) {}

  setMistakes(mistakes: MistakeRecord[], selectId?: string): void {
    this.mistakes = mistakes;
    if (selectId) {
      this.selectedId = selectId;
      this.showManualForm = false;
    } else if (!this.selectedId && mistakes.length > 0) {
      this.selectedId = mistakes[0].id;
    }
    this.render();
  }

  openManualAnalyze(): void {
    this.showManualForm = true;
    this.render();
  }

  private render(): void {
    this.renderList();
    if (this.showManualForm) {
      this.renderManualForm();
      return;
    }
    const current = this.mistakes.find((m) => m.id === this.selectedId) || this.mistakes[0];
    if (!current) {
      this.detailEl.innerHTML = `
        <div class="empty-state">
          <p>还没有记录到报错。</p>
          <p>在 VS Code 保存出错代码、通过 CLI 监听老旧编辑器目录，或点击左上角「+ 手动贴报错」即可体验四段式新手教学与自我进化记忆。</p>
        </div>
      `;
      return;
    }
    this.selectedId = current.id;
    this.renderMistakeDetail(current);
  }

  private renderList(): void {
    if (this.mistakes.length === 0) {
      this.listEl.innerHTML = `<div class="empty-state">暂无错题记忆</div>`;
      return;
    }
    this.listEl.innerHTML = this.mistakes
      .map(
        (m) => `
      <div class="list-card ${!this.showManualForm && m.id === this.selectedId ? 'active' : ''}" data-id="${escapeHtml(m.id)}">
        <div class="list-card-top">
          <span class="lang-tag">${escapeHtml(m.language)}</span>
          <span class="list-card-meta">${m.occurrences > 1 ? `复发 ×${m.occurrences}` : new Date(m.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        <div class="list-card-title">${escapeHtml(m.explanation.plainTranslation || m.errorMessage)}</div>
        <div class="list-card-meta">${escapeHtml(m.filePath)}${m.line ? `:${m.line}` : ''}</div>
      </div>
    `,
      )
      .join('');

    this.listEl.querySelectorAll<HTMLElement>('.list-card').forEach((card) => {
      card.addEventListener('click', () => {
        this.selectedId = card.dataset.id || null;
        this.showManualForm = false;
        this.render();
      });
    });
  }

  private renderManualForm(): void {
    this.detailEl.innerHTML = `
      <div class="card">
        <div class="card-title">
          <span>手动提交代码报错（兼容任意老旧编辑器）</span>
          <button id="btn-cancel-manual" class="btn-subtle">返回错题列表</button>
        </div>
        <div class="form-grid">
          <div class="form-field">
            <label>编程语言</label>
            <select id="manual-lang" class="input">
              <option value="c">C / C++</option>
              <option value="python">Python</option>
              <option value="java">Java</option>
            </select>
          </div>
          <div class="form-field">
            <label>文件名（可选）</label>
            <input id="manual-file" class="input" placeholder="例如 main.c / app.py / Main.java" value="demo.c" />
          </div>
        </div>
        <div class="form-field">
          <label>编译器 / 终端报错信息（必填）</label>
          <textarea id="manual-error" class="textarea" placeholder="把 Dev-C++ / 终端 / 编辑器里的报错粘贴到这里..."></textarea>
        </div>
        <div class="form-field">
          <label>出错附近的代码片段</label>
          <textarea id="manual-code" class="textarea" style="min-height: 120px" placeholder="粘贴出错的几行代码，导师会按新手视角一步步讲透..."></textarea>
        </div>
        <button id="btn-submit-manual" class="btn-primary">开始新手讲解并写入知识图谱</button>
      </div>
    `;

    this.detailEl.querySelector('#btn-cancel-manual')?.addEventListener('click', () => {
      this.showManualForm = false;
      this.render();
    });

    this.detailEl.querySelector('#btn-submit-manual')?.addEventListener('click', async () => {
      const btn = this.detailEl.querySelector<HTMLButtonElement>('#btn-submit-manual')!;
      const language = (this.detailEl.querySelector<HTMLSelectElement>('#manual-lang')?.value ||
        'c') as SupportedLanguage;
      const filePath =
        this.detailEl.querySelector<HTMLInputElement>('#manual-file')?.value.trim() || 'demo';
      const errorMessage =
        this.detailEl.querySelector<HTMLTextAreaElement>('#manual-error')?.value.trim() || '';
      const codeContext =
        this.detailEl.querySelector<HTMLTextAreaElement>('#manual-code')?.value || '';

      if (!errorMessage) {
        this.hooks.notify('请先粘贴报错信息');
        return;
      }

      btn.disabled = true;
      btn.textContent = '导师正在结合你的历史经验分析中...';
      try {
        const res = await this.api.analyzeError({
          language,
          filePath,
          errorMessage,
          codeContext,
          source: 'manual',
          editor: 'web',
          forceRefresh: true,
        });
        this.showManualForm = false;
        this.selectedId = res.mistake.id;
        this.hooks.onAnalyzed(res.mistake);
        this.hooks.notify('讲解完成，已自动更新知识图谱与经验记忆！');
      } catch (err) {
        this.hooks.notify(err instanceof Error ? err.message : '分析失败');
      } finally {
        btn.disabled = false;
        btn.textContent = '开始新手讲解并写入知识图谱';
      }
    });
  }

  private renderMistakeDetail(m: MistakeRecord): void {
    const exp = m.explanation;
    const nodeChips = m.nodeIds
      .map((id) => {
        const node = this.hooks.getNodeById(id);
        const title = node ? node.title : id;
        return `<button class="node-chip" data-node="${escapeHtml(id)}">↗ ${escapeHtml(title)}</button>`;
      })
      .join('');

    const history = this.chatLogs.get(m.id) || [];

    this.detailEl.innerHTML = `
      <div class="card card-amber">
        <div class="card-title">
          <span>① 人话翻译报错 ${exp.isFallback ? '· 本地规则模式' : '· AI 新手导师'}</span>
          <span class="lang-tag">${escapeHtml(m.language)} · ${escapeHtml(m.filePath)}${m.line ? `:${m.line}` : ''}</span>
        </div>
        <p class="lead-text">${escapeHtml(exp.plainTranslation)}</p>
        <pre class="code-block" style="margin-top:10px; color:#f29ca3">${escapeHtml(m.errorMessage)}</pre>
      </div>

      <div class="card">
        <div class="card-title">
          <span>② 底层原因拆解（为什么计算机会报错？）</span>
          ${m.nodeIds[0] ? `<button class="btn-subtle" id="btn-review-this" data-node="${escapeHtml(m.nodeIds[0])}">立即测验此知识点</button>` : ''}
        </div>
        <p class="body-text">${escapeHtml(exp.rootCause)}</p>
        <div class="chip-row">${nodeChips}</div>
      </div>

      <div class="card">
        <div class="card-title"><span>③ 一步步修改思路（先自己试着改）</span></div>
        <ol class="step-list">
          ${exp.fixSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}
        </ol>
        <div class="pitfall-box" style="margin-top: 12px">
          <strong>防踩坑口诀：</strong>${escapeHtml(exp.pitfallTip)}
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>④ 参考修复对比（Diff · 默认折叠防直接抄答案）</span>
          <button id="btn-toggle-diff" class="btn-subtle">展开参考代码</button>
        </div>
        <div id="diff-panel" class="hidden">
          <p class="body-text" style="margin-bottom:8px">${escapeHtml(exp.diffSummary)}</p>
          <div class="diff-grid">
            <div>
              <div class="diff-label bad">− 报错原片段</div>
              <pre class="code-block">${escapeHtml(exp.originalCodeSnippet || m.codeContext)}</pre>
            </div>
            <div>
              <div class="diff-label good">+ 参考修复片段</div>
              <pre class="code-block">${escapeHtml(exp.fixedCodeSnippet || '// 暂无参考代码')}</pre>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-title"><span>没听懂？继续向导师追问</span></div>
        <div id="followup-log" class="followup-log">
          ${history
            .map(
              (item) =>
                `<div class="chat-msg ${item.role}">${escapeHtml(item.content)}</div>`,
            )
            .join('')}
        </div>
        <div class="followup-box">
          <input id="followup-input" class="input" placeholder="例如：能举一个更简单的生活例子吗？为什么这里不能直接写 == ？" />
          <button id="btn-send-followup" class="btn-primary">追问</button>
        </div>
      </div>
    `;

    // 绑定节点跳转
    this.detailEl.querySelectorAll<HTMLButtonElement>('.node-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.node) this.hooks.onJumpToNode(btn.dataset.node);
      });
    });

    // 绑定立即测验
    this.detailEl.querySelector<HTMLButtonElement>('#btn-review-this')?.addEventListener('click', (e) => {
      const nodeId = (e.currentTarget as HTMLButtonElement).dataset.node;
      if (nodeId) this.hooks.onStartNodeReview(nodeId);
    });

    // 折叠/展开 Diff
    const toggleBtn = this.detailEl.querySelector<HTMLButtonElement>('#btn-toggle-diff');
    const diffPanel = this.detailEl.querySelector<HTMLElement>('#diff-panel');
    toggleBtn?.addEventListener('click', () => {
      if (!diffPanel) return;
      const isHidden = diffPanel.classList.toggle('hidden');
      toggleBtn.textContent = isHidden ? '展开参考代码' : '收起参考代码';
    });

    // 追问发送
    const sendFollowUp = async () => {
      const input = this.detailEl.querySelector<HTMLInputElement>('#followup-input');
      const btn = this.detailEl.querySelector<HTMLButtonElement>('#btn-send-followup');
      const question = input?.value.trim() || '';
      if (!question || !btn || !input) return;

      const logs = this.chatLogs.get(m.id) || [];
      logs.push({ role: 'user', content: question });
      this.chatLogs.set(m.id, logs);
      input.value = '';
      btn.disabled = true;
      btn.textContent = '思考中...';
      this.renderMistakeDetail(m);

      try {
        const res = await this.api.followUp({
          mistakeId: m.id,
          nodeId: m.nodeIds[0],
          question,
          history: logs.slice(0, -1),
        });
        logs.push({ role: 'assistant', content: res.answer });
        this.chatLogs.set(m.id, logs);
      } catch (err) {
        logs.push({
          role: 'assistant',
          content: `追问失败：${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        this.renderMistakeDetail(m);
      }
    };

    this.detailEl.querySelector('#btn-send-followup')?.addEventListener('click', sendFollowUp);
    this.detailEl.querySelector('#followup-input')?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') sendFollowUp();
    });
  }
}
