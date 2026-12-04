import type {
  KnowledgeNode,
  MistakeRecord,
  SupportedLanguage,
} from '@code-mentor/shared';
import type { MentorApiClient } from './api.js';
import { getUiLang, localizeNodeTitle, t } from './i18n.js';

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

  rerender(): void {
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
      this.detailEl.innerHTML = `<div class="empty-state"><p>${escapeHtml(t('emptyMistakes'))}</p></div>`;
      return;
    }
    this.selectedId = current.id;
    this.renderMistakeDetail(current);
  }

  private renderList(): void {
    if (this.mistakes.length === 0) {
      this.listEl.innerHTML = `<div class="empty-state">${escapeHtml(t('noMistakeMemory'))}</div>`;
      return;
    }
    const locale = getUiLang() === 'en' ? 'en-US' : 'zh-CN';
    this.listEl.innerHTML = this.mistakes
      .map(
        (m) => `
      <div class="list-card ${!this.showManualForm && m.id === this.selectedId ? 'active' : ''}" data-id="${escapeHtml(m.id)}">
        <div class="list-card-top">
          <span class="lang-tag">${escapeHtml(m.language)}</span>
          <span class="list-card-meta">${m.occurrences > 1 ? `×${m.occurrences}` : new Date(m.updatedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</span>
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
          <span>${escapeHtml(t('manualCardTitle'))}</span>
          <button id="btn-cancel-manual" class="btn-subtle">${escapeHtml(t('btnBackList'))}</button>
        </div>
        <div class="form-grid">
          <div class="form-field">
            <label>${escapeHtml(t('labelProgLang'))}</label>
            <select id="manual-lang" class="input">
              <option value="c">C / C++</option>
              <option value="python">Python</option>
              <option value="java">Java</option>
            </select>
          </div>
          <div class="form-field">
            <label>${escapeHtml(t('labelFileName'))}</label>
            <input id="manual-file" class="input" placeholder="main.c / app.py / Main.java" value="demo.c" />
          </div>
        </div>
        <div class="form-field">
          <label>${escapeHtml(t('labelErrorMsg'))}</label>
          <textarea id="manual-error" class="textarea" placeholder="${escapeHtml(t('placeholderError'))}"></textarea>
        </div>
        <div class="form-field">
          <label>${escapeHtml(t('labelCodeSnippet'))}</label>
          <textarea id="manual-code" class="textarea" style="min-height: 120px" placeholder="${escapeHtml(t('placeholderCode'))}"></textarea>
        </div>
        <button id="btn-submit-manual" class="btn-primary">${escapeHtml(t('btnAnalyzeNow'))}</button>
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
        this.hooks.notify(t('toastNeedError'));
        return;
      }

      btn.disabled = true;
      btn.textContent = t('btnAnalyzing');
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
        this.hooks.notify(t('toastAnalyzed'));
      } catch (err) {
        this.hooks.notify(err instanceof Error ? err.message : 'Error');
      } finally {
        btn.disabled = false;
        btn.textContent = t('btnAnalyzeNow');
      }
    });
  }

  private renderMistakeDetail(m: MistakeRecord): void {
    const exp = m.explanation;
    const nodeChips = m.nodeIds
      .map((id) => {
        const node = this.hooks.getNodeById(id);
        const title = node ? localizeNodeTitle(node) : id;
        return `<button class="node-chip" data-node="${escapeHtml(id)}">↗ ${escapeHtml(title)}</button>`;
      })
      .join('');

    const history = this.chatLogs.get(m.id) || [];

    this.detailEl.innerHTML = `
      <div class="card card-amber">
        <div class="card-title">
          <span>${escapeHtml(t('sec1Title'))} · ${escapeHtml(exp.isFallback ? t('modeFallback') : t('modeAi'))}</span>
          <span class="lang-tag">${escapeHtml(m.language)} · ${escapeHtml(m.filePath)}${m.line ? `:${m.line}` : ''}</span>
        </div>
        <p class="lead-text">${escapeHtml(exp.plainTranslation)}</p>
        <pre class="code-block" style="margin-top:10px; color:#f29ca3">${escapeHtml(m.errorMessage)}</pre>
      </div>

      <div class="card">
        <div class="card-title">
          <span>${escapeHtml(t('sec2Title'))}</span>
          ${m.nodeIds[0] ? `<button class="btn-subtle" id="btn-review-this" data-node="${escapeHtml(m.nodeIds[0])}">${escapeHtml(t('btnCheckThis'))}</button>` : ''}
        </div>
        <p class="body-text">${escapeHtml(exp.rootCause)}</p>
        <div class="chip-row">${nodeChips}</div>
      </div>

      <div class="card">
        <div class="card-title"><span>${escapeHtml(t('sec3Title'))}</span></div>
        <ol class="step-list">
          ${exp.fixSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}
        </ol>
        <div class="pitfall-box" style="margin-top: 12px">
          <strong>${escapeHtml(t('pitfallPrefix'))}</strong>${escapeHtml(exp.pitfallTip)}
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>${escapeHtml(t('sec4Title'))}</span>
          <button id="btn-toggle-diff" class="btn-subtle">${escapeHtml(t('btnExpandDiff'))}</button>
        </div>
        <div id="diff-panel" class="hidden">
          <p class="body-text" style="margin-bottom:8px">${escapeHtml(exp.diffSummary)}</p>
          <div class="diff-grid">
            <div>
              <div class="diff-label bad">${escapeHtml(t('diffBad'))}</div>
              <pre class="code-block">${escapeHtml(exp.originalCodeSnippet || m.codeContext)}</pre>
            </div>
            <div>
              <div class="diff-label good">${escapeHtml(t('diffGood'))}</div>
              <pre class="code-block">${escapeHtml(exp.fixedCodeSnippet || '// N/A')}</pre>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-title"><span>${escapeHtml(t('followUpTitle'))}</span></div>
        <div id="followup-log" class="followup-log">
          ${history
            .map(
              (item) =>
                `<div class="chat-msg ${item.role}">${escapeHtml(item.content)}</div>`,
            )
            .join('')}
        </div>
        <div class="followup-box">
          <input id="followup-input" class="input" placeholder="${escapeHtml(t('followUpPlaceholder'))}" />
          <button id="btn-send-followup" class="btn-primary">${escapeHtml(t('btnSendFollowUp'))}</button>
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
      toggleBtn.textContent = isHidden ? t('btnExpandDiff') : t('btnCollapseDiff');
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
      btn.textContent = t('btnThinking');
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
          content: `${err instanceof Error ? err.message : String(err)}`,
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
