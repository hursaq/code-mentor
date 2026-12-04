import type {
  KnowledgeGraphSnapshot,
  ReviewQuestion,
  ReviewQueueItem,
  SubmitReviewResult,
} from '@code-mentor/shared';
import type { MentorApiClient } from './api.js';
import { formatStatusText } from './graphView.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class ReviewView {
  private queue: ReviewQueueItem[] = [];
  private activeQuestion: ReviewQuestion | null = null;
  private selectedOption = '';
  private lastResult: SubmitReviewResult | null = null;
  private loading = false;

  constructor(
    private readonly queueEl: HTMLElement,
    private readonly stageEl: HTMLElement,
    private readonly api: MentorApiClient,
    private readonly hooks: {
      onStateUpdated: (graph: KnowledgeGraphSnapshot, queue: ReviewQueueItem[]) => void;
      notify: (msg: string) => void;
    },
  ) {}

  setQueue(queue: ReviewQueueItem[]): void {
    this.queue = queue;
    this.renderQueue();
    if (!this.activeQuestion && !this.loading) {
      this.renderEmptyStage();
    }
  }

  async startReviewForNode(nodeId?: string): Promise<void> {
    this.loading = true;
    this.lastResult = null;
    this.selectedOption = '';
    this.stageEl.innerHTML = `<div class="empty-state">正在结合你的历史错题生成交互式微测验...</div>`;
    try {
      const res = await this.api.generateReviewQuestion({ nodeId });
      this.activeQuestion = res.question;
      this.renderQuestionStage();
    } catch (err) {
      this.stageEl.innerHTML = `<div class="empty-state">生成测验题失败：${escapeHtml(
        err instanceof Error ? err.message : String(err),
      )}</div>`;
    } finally {
      this.loading = false;
    }
  }

  private renderQueue(): void {
    if (this.queue.length === 0) {
      this.queueEl.innerHTML = `
        <div class="empty-state">
          当前没有待复习的薄弱点！<br/>
          写代码出错后，系统会自动将易错点加入间隔重复队列。
        </div>
      `;
      return;
    }

    this.queueEl.innerHTML = this.queue
      .map(
        (item) => `
      <div class="list-card ${this.activeQuestion?.nodeId === item.node.id ? 'active' : ''}" data-node="${escapeHtml(item.node.id)}">
        <div class="list-card-top">
          <span class="status-pill ${item.node.status}">${escapeHtml(formatStatusText(item.node.status, item.node.isFocus))}</span>
          <span class="lang-tag">${escapeHtml(item.node.language)}</span>
        </div>
        <div class="list-card-title">${escapeHtml(item.node.title)}</div>
        <div class="list-card-meta">${escapeHtml(item.reason)}</div>
      </div>
    `,
      )
      .join('');

    this.queueEl.querySelectorAll<HTMLElement>('.list-card').forEach((card) => {
      card.addEventListener('click', () => {
        const nodeId = card.dataset.node;
        if (nodeId) void this.startReviewForNode(nodeId);
      });
    });
  }

  private renderEmptyStage(): void {
    const hasDue = this.queue.length > 0;
    const summaryText = hasDue
      ? `当前有 <strong>${this.queue.length}</strong> 个历史易错知识点等待巩固。每完成一次微测验（找 Bug / 预测输出 / 微改错），系统会自动按 SM-2 遗忘曲线安排下次复习，并推动知识图谱节点从「琥珀告警」晋升为「亮白已掌握」。`
      : '你目前还没有触发过易错记录，也可以点击下方按钮随机抽一道基础骨架概念题进行热身检验。';
    this.stageEl.innerHTML = `
      <div class="card" style="max-width:640px; margin: 12px auto;">
        <div class="card-title"><span>易错知识点微测验（Check 驱动图谱状态）</span></div>
        <p class="body-text">${summaryText}</p>
        <div style="margin-top: 16px">
          <button id="btn-start-next-review" class="btn-primary">
            ${hasDue ? '开始复习最紧急的易错点' : '开始基础概念热身测验'}
          </button>
        </div>
      </div>
    `;
    this.stageEl
      .querySelector('#btn-start-next-review')
      ?.addEventListener('click', () => void this.startReviewForNode());
  }

  private renderQuestionStage(): void {
    const q = this.activeQuestion;
    if (!q) {
      this.renderEmptyStage();
      return;
    }

    const typeLabel =
      q.type === 'find_bug'
        ? '找 Bug 检验'
        : q.type === 'predict_output'
          ? '预测执行结果'
          : '微改错实战';

    const hasOptions = Boolean(q.options && q.options.length > 0);

    this.stageEl.innerHTML = `
      <div class="card" style="max-width:760px;">
        <div class="card-title">
          <span>${escapeHtml(typeLabel)} · ${escapeHtml(q.nodeTitle)}</span>
          <span class="lang-tag">${escapeHtml(q.language)}</span>
        </div>
        <p class="lead-text" style="margin-bottom:10px">${escapeHtml(q.prompt)}</p>
        ${q.codeSnippet ? `<pre class="code-block">${escapeHtml(q.codeSnippet)}</pre>` : ''}

        ${
          hasOptions
            ? `<div class="option-list">
                 ${q.options!
                   .map(
                     (opt) => `
                   <div class="option-item ${this.selectedOption === opt.key ? 'selected' : ''}" data-key="${escapeHtml(opt.key)}">
                     <span class="option-key">${escapeHtml(opt.key)}</span>
                     <span>${escapeHtml(opt.label)}</span>
                   </div>
                 `,
                   )
                   .join('')}
               </div>`
            : `<div class="form-field" style="margin-top:12px">
                 <label>请输入你修正后的关键代码：</label>
                 <textarea id="mini-fix-input" class="textarea" placeholder="写出修正后的代码行...">${escapeHtml(this.selectedOption)}</textarea>
               </div>`
        }

        <div style="display:flex; gap:8px; align-items:center; margin-top:12px; flex-wrap:wrap">
          <button id="btn-submit-answer" class="btn-primary" ${this.lastResult ? 'disabled' : ''}>提交检验</button>
          <button id="btn-toggle-hint" class="btn-subtle">查看提示</button>
          <button id="btn-next-question" class="btn-subtle">换一题 / 下一题</button>
        </div>

        <div id="hint-box" class="pitfall-box hidden" style="margin-top:10px">
          <strong>提示：</strong>${escapeHtml(q.hint)}
        </div>

        ${
          this.lastResult
            ? `<div class="result-banner ${this.lastResult.passed ? 'pass' : 'fail'}">
                 <div><strong>${this.lastResult.passed ? '✓ 检验通过！' : '✕ 暂未通过，已留在待复习队列'}</strong>
                 （图谱状态：${escapeHtml(formatStatusText(this.lastResult.previousStatus))} → <strong>${escapeHtml(formatStatusText(this.lastResult.newStatus))}</strong>）</div>
                 <div style="margin-top:6px">${escapeHtml(this.lastResult.feedback)}</div>
               </div>`
            : ''
        }
      </div>
    `;

    this.stageEl.querySelectorAll<HTMLElement>('.option-item').forEach((el) => {
      el.addEventListener('click', () => {
        if (this.lastResult) return;
        this.selectedOption = el.dataset.key || '';
        this.renderQuestionStage();
      });
    });

    this.stageEl.querySelector('#btn-toggle-hint')?.addEventListener('click', () => {
      this.stageEl.querySelector('#hint-box')?.classList.toggle('hidden');
    });

    this.stageEl.querySelector('#btn-next-question')?.addEventListener('click', () => {
      void this.startReviewForNode();
    });

    this.stageEl.querySelector('#btn-submit-answer')?.addEventListener('click', async () => {
      const btn = this.stageEl.querySelector<HTMLButtonElement>('#btn-submit-answer')!;
      const answer = hasOptions
        ? this.selectedOption
        : this.stageEl.querySelector<HTMLTextAreaElement>('#mini-fix-input')?.value.trim() || '';

      if (!answer) {
        this.hooks.notify('请先选择选项或填写修正代码');
        return;
      }

      btn.disabled = true;
      btn.textContent = '判题中...';
      try {
        const res = await this.api.submitReviewAnswer(q.id, answer);
        this.lastResult = res.result;
        this.queue = res.queue;
        this.hooks.onStateUpdated(res.graph, res.queue);
        this.renderQueue();
        this.renderQuestionStage();
      } catch (err) {
        this.hooks.notify(err instanceof Error ? err.message : '提交失败');
        btn.disabled = false;
        btn.textContent = '提交检验';
      }
    });
  }
}
