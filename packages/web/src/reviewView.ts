import type {
  KnowledgeGraphSnapshot,
  ReviewQuestion,
  ReviewQueueItem,
  SubmitReviewResult,
} from '@code-mentor/shared';
import type { MentorApiClient } from './api.js';
import { formatStatusText } from './graphView.js';
import { localizeNodeTitle, t } from './i18n.js';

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

  rerender(): void {
    this.renderQueue();
    if (this.activeQuestion) {
      this.renderQuestionStage();
    } else if (!this.loading) {
      this.renderEmptyStage();
    }
  }

  async startReviewForNode(nodeId?: string): Promise<void> {
    this.loading = true;
    this.lastResult = null;
    this.selectedOption = '';
    this.stageEl.innerHTML = `<div class="empty-state">${escapeHtml(t('generatingCheck'))}</div>`;
    try {
      const res = await this.api.generateReviewQuestion({ nodeId });
      this.activeQuestion = res.question;
      this.renderQuestionStage();
    } catch (err) {
      this.stageEl.innerHTML = `<div class="empty-state">${escapeHtml(
        err instanceof Error ? err.message : String(err),
      )}</div>`;
    } finally {
      this.loading = false;
    }
  }

  private renderQueue(): void {
    if (this.queue.length === 0) {
      this.queueEl.innerHTML = `<div class="empty-state">${escapeHtml(t('emptyQueue'))}</div>`;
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
        <div class="list-card-title">${escapeHtml(localizeNodeTitle(item.node))}</div>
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
      ? `${escapeHtml(t('reviewDueDescPrefix'))} <strong>${this.queue.length}</strong> ${escapeHtml(t('reviewDueDescSuffix'))}`
      : escapeHtml(t('reviewEmptyDesc'));
    this.stageEl.innerHTML = `
      <div class="card" style="max-width:640px; margin: 12px auto;">
        <div class="card-title"><span>${escapeHtml(t('reviewCardTitle'))}</span></div>
        <p class="body-text">${summaryText}</p>
        <div style="margin-top: 16px">
          <button id="btn-start-next-review" class="btn-primary">
            ${escapeHtml(hasDue ? t('btnStartDue') : t('btnStartWarmup'))}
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
        ? t('typeFindBug')
        : q.type === 'predict_output'
          ? t('typePredict')
          : t('typeMiniFix');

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
                 <label>${escapeHtml(t('miniFixLabel'))}</label>
                 <textarea id="mini-fix-input" class="textarea" placeholder="${escapeHtml(t('miniFixPlaceholder'))}">${escapeHtml(this.selectedOption)}</textarea>
               </div>`
        }

        <div style="display:flex; gap:8px; align-items:center; margin-top:12px; flex-wrap:wrap">
          <button id="btn-submit-answer" class="btn-primary" ${this.lastResult ? 'disabled' : ''}>${escapeHtml(t('btnSubmitCheck'))}</button>
          <button id="btn-toggle-hint" class="btn-subtle">${escapeHtml(t('btnHint'))}</button>
          <button id="btn-next-question" class="btn-subtle">${escapeHtml(t('btnNextQuestion'))}</button>
        </div>

        <div id="hint-box" class="pitfall-box hidden" style="margin-top:10px">
          <strong>${escapeHtml(t('hintPrefix'))}</strong>${escapeHtml(q.hint)}
        </div>

        ${
          this.lastResult
            ? `<div class="result-banner ${this.lastResult.passed ? 'pass' : 'fail'}">
                 <div><strong>${escapeHtml(this.lastResult.passed ? t('checkPassed') : t('checkFailed'))}</strong>
                 （${escapeHtml(t('statusTransition'))}${escapeHtml(formatStatusText(this.lastResult.previousStatus))} → <strong>${escapeHtml(formatStatusText(this.lastResult.newStatus))}</strong>）</div>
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
        this.hooks.notify(t('needAnswer'));
        return;
      }

      btn.disabled = true;
      btn.textContent = t('btnGrading');
      try {
        const res = await this.api.submitReviewAnswer(q.id, answer);
        this.lastResult = res.result;
        this.queue = res.queue;
        this.hooks.onStateUpdated(res.graph, res.queue);
        this.renderQueue();
        this.renderQuestionStage();
      } catch (err) {
        this.hooks.notify(err instanceof Error ? err.message : 'Error');
        btn.disabled = false;
        btn.textContent = t('btnSubmitCheck');
      }
    });
  }
}
