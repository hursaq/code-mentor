import type {
  KnowledgeGraphSnapshot,
  KnowledgeNode,
  MistakeRecord,
  ReviewQueueItem,
  SupportedLanguage,
} from '@code-mentor/shared';
import { MentorApiClient } from './api.js';
import { ExplainView } from './explainView.js';
import { formatStatusText, KnowledgeGraphView } from './graphView.js';
import {
  getUiLang,
  localizeNodeSummary,
  localizeNodeTitle,
  setUiLang,
  t,
  type I18nKey,
} from './i18n.js';
import { ReviewView } from './reviewView.js';
import { SettingsView } from './settingsView.js';

declare global {
  interface Window {
    __setMentorTheme?: (theme: 'light' | 'dark') => void;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

type TabKey = 'graph' | 'explain' | 'review' | 'settings';

/** 自动同步宿主编辑器或操作系统的深色 / 浅色主题 */
function initHostThemeSync(): void {
  const applyTheme = (theme: 'light' | 'dark') => {
    document.documentElement.setAttribute('data-theme', theme);
  };

  window.__setMentorTheme = applyTheme;

  const detectTheme = () => {
    // 1. 优先响应 VS Code 实时写入 body 的官方主题类
    const cls = document.body.classList;
    if (cls.contains('vscode-light') || cls.contains('vscode-high-contrast-light')) {
      applyTheme('light');
      return;
    }
    if (cls.contains('vscode-dark') || cls.contains('vscode-high-contrast')) {
      applyTheme('dark');
      return;
    }

    // 2. 其次响应 Visual Studio WebView2 传入的 URL query 参数 (?theme=light|dark)
    const paramTheme = new URLSearchParams(window.location.search).get('theme');
    if (paramTheme === 'light' || paramTheme === 'dark') {
      applyTheme(paramTheme);
      return;
    }

    // 3. 独立浏览器自动跟随系统深浅色模式
    const prefersLight =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: light)').matches;
    applyTheme(prefersLight ? 'light' : 'dark');
  };

  detectTheme();

  // 实时监听 VS Code 主题切换（body class 动态变更）
  const observer = new MutationObserver(() => detectTheme());
  observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // 实时监听系统深浅色切换
  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener?.('change', () => detectTheme());
  }
}

class CodeMentorApp {
  private readonly api = new MentorApiClient();
  private graphView!: KnowledgeGraphView;
  private explainView!: ExplainView;
  private reviewView!: ReviewView;
  private settingsView!: SettingsView;

  private activeTab: TabKey = 'graph';
  private langFilter: SupportedLanguage | undefined = undefined;
  private graphSnapshot: KnowledgeGraphSnapshot | null = null;
  private mistakes: MistakeRecord[] = [];
  private reviewQueue: ReviewQueueItem[] = [];
  private openedDrawerNode: KnowledgeNode | null = null;
  private toastTimer: number | null = null;

  async init(): Promise<void> {
    initHostThemeSync();
    setUiLang(getUiLang());

    const svg = document.getElementById('graph-svg') as unknown as SVGSVGElement;
    this.graphView = new KnowledgeGraphView(svg, (node) => void this.openNodeDrawer(node));

    this.explainView = new ExplainView(
      document.getElementById('mistake-list')!,
      document.getElementById('explain-detail')!,
      this.api,
      {
        getNodeById: (id) => this.graphSnapshot?.nodes.find((n) => n.id === id),
        onJumpToNode: (nodeId) => {
          this.switchTab('graph');
          const node = this.graphSnapshot?.nodes.find((n) => n.id === nodeId);
          if (node) {
            this.graphView.selectNode(nodeId);
            void this.openNodeDrawer(node);
          }
        },
        onStartNodeReview: (nodeId) => {
          this.switchTab('review');
          void this.reviewView.startReviewForNode(nodeId);
        },
        onAnalyzed: (mistake) => {
          void this.refreshAll(mistake.id);
        },
        notify: (msg) => this.showToast(msg),
      },
    );

    this.reviewView = new ReviewView(
      document.getElementById('review-queue-list')!,
      document.getElementById('review-stage')!,
      this.api,
      {
        onStateUpdated: (graph, queue) => {
          this.graphSnapshot = graph;
          this.reviewQueue = queue;
          this.graphView.setGraph(graph);
          this.updateBadges();
        },
        notify: (msg) => this.showToast(msg),
      },
    );

    this.settingsView = new SettingsView(
      document.getElementById('settings-container')!,
      this.api,
      (msg) => this.showToast(msg),
    );

    this.applyStaticI18n();
    this.bindChromeEvents();
    this.connectRealtime();
    await this.refreshAll();

    const params = new URLSearchParams(window.location.search);
    const initialTab = params.get('tab') as TabKey | null;
    if (initialTab && ['graph', 'explain', 'review', 'settings'].includes(initialTab)) {
      this.switchTab(initialTab);
    }
  }

  private applyStaticI18n(): void {
    const liveEl = document.getElementById('brand-live-text');
    if (liveEl) liveEl.textContent = t('liveSubtitle');

    document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n as I18nKey | undefined;
      if (key) el.textContent = t(key);
    });

    const toggleBtn = document.getElementById('btn-ui-lang');
    if (toggleBtn) {
      toggleBtn.textContent = getUiLang() === 'zh' ? 'EN' : '中文';
    }
  }

  private toggleUiLanguage(): void {
    const next = getUiLang() === 'zh' ? 'en' : 'zh';
    setUiLang(next);
    this.applyStaticI18n();
    if (this.graphSnapshot) this.graphView.setGraph(this.graphSnapshot);
    this.explainView.rerender();
    this.reviewView.rerender();
    this.settingsView.rerender();
    if (this.openedDrawerNode && !document.getElementById('node-drawer')?.classList.contains('hidden')) {
      void this.openNodeDrawer(this.openedDrawerNode);
    }
  }

  private bindChromeEvents(): void {
    document.querySelectorAll<HTMLButtonElement>('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab as TabKey;
        this.switchTab(tab);
      });
    });

    document.getElementById('btn-ui-lang')?.addEventListener('click', () => {
      this.toggleUiLanguage();
    });

    const langSelect = document.getElementById('lang-filter') as HTMLSelectElement;
    langSelect.addEventListener('change', () => {
      const val = langSelect.value as SupportedLanguage | '';
      this.langFilter = val || undefined;
      void this.refreshAll(undefined, true);
    });

    document.getElementById('btn-zoom-in')?.addEventListener('click', () => this.graphView.zoomBy(1.18));
    document.getElementById('btn-zoom-out')?.addEventListener('click', () => this.graphView.zoomBy(0.84));
    document.getElementById('btn-zoom-reset')?.addEventListener('click', () => this.graphView.fitToView());
    document.getElementById('drawer-close')?.addEventListener('click', () => {
      document.getElementById('node-drawer')?.classList.add('hidden');
      this.openedDrawerNode = null;
      this.graphView.selectNode(null);
    });
    document.getElementById('btn-open-manual')?.addEventListener('click', () => {
      this.explainView.openManualAnalyze();
    });
    document.getElementById('btn-refresh-review')?.addEventListener('click', () => {
      void this.refreshAll();
    });
  }

  private switchTab(tab: TabKey): void {
    this.activeTab = tab;
    document.querySelectorAll<HTMLButtonElement>('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    document.querySelectorAll<HTMLElement>('.view-pane').forEach((pane) => {
      pane.classList.toggle('active', pane.id === `view-${tab}`);
    });
    if (tab === 'graph') {
      setTimeout(() => this.graphView.fitToView(), 30);
    } else if (tab === 'settings') {
      void this.settingsView.refresh();
    }
  }

  private connectRealtime(): void {
    const dot = document.getElementById('conn-dot')!;
    this.api.connectEvents(
      (event) => {
        if (event.type === 'mistake_analyzed') {
          this.showToast(`${t('toastCaptured')}${event.mistake.explanation.plainTranslation.slice(0, 32)}`);
          void this.refreshAll(event.mistake.id);
        } else if (event.type === 'graph_updated' || event.type === 'review_updated') {
          void this.refreshAll();
        }
      },
      (online) => {
        dot.classList.toggle('online', online);
      },
    );
  }

  private async refreshAll(selectMistakeId?: string, autoFitGraph = false): Promise<void> {
    try {
      const [graph, mistakeRes, reviewRes] = await Promise.all([
        this.api.getGraph(this.langFilter),
        this.api.listMistakes(this.langFilter),
        this.api.getReviewQueue(this.langFilter),
      ]);
      this.graphSnapshot = graph;
      this.mistakes = mistakeRes.mistakes;
      this.reviewQueue = reviewRes.queue;

      this.graphView.setGraph(graph, autoFitGraph);
      this.explainView.setMistakes(this.mistakes, selectMistakeId);
      this.reviewView.setQueue(this.reviewQueue);
      this.updateBadges();
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err));
    }
  }

  private updateBadges(): void {
    const mBadge = document.getElementById('badge-mistakes')!;
    const rBadge = document.getElementById('badge-review')!;

    if (this.mistakes.length > 0) {
      mBadge.textContent = String(this.mistakes.length);
      mBadge.classList.remove('hidden');
    } else {
      mBadge.classList.add('hidden');
    }

    if (this.reviewQueue.length > 0) {
      rBadge.textContent = String(this.reviewQueue.length);
      rBadge.classList.remove('hidden');
    } else {
      rBadge.classList.add('hidden');
    }
  }

  private async openNodeDrawer(node: KnowledgeNode): Promise<void> {
    this.openedDrawerNode = node;
    const drawer = document.getElementById('node-drawer')!;
    const titleEl = document.getElementById('drawer-title')!;
    const pillEl = document.getElementById('drawer-status-pill')!;
    const bodyEl = document.getElementById('drawer-body')!;

    drawer.classList.remove('hidden');
    titleEl.textContent = localizeNodeTitle(node);
    pillEl.className = `status-pill ${node.status}`;
    pillEl.textContent = formatStatusText(node.status, node.isFocus);
    bodyEl.innerHTML = `<div class="empty-state">${escapeHtml(t('drawerLoading'))}</div>`;

    try {
      const detail = await this.api.getNodeDetail(node.id);
      const prereqHtml =
        detail.prerequisites.length > 0
          ? detail.prerequisites
              .map(
                (p) =>
                  `<button class="node-chip" data-jump="${escapeHtml(p.id)}">↑ ${escapeHtml(localizeNodeTitle(p))}</button>`,
              )
              .join('')
          : `<span class="list-card-meta">${escapeHtml(t('drawerRootHint'))}</span>`;

      const depHtml =
        detail.dependents.length > 0
          ? detail.dependents
              .map(
                (d) =>
                  `<button class="node-chip" data-jump="${escapeHtml(d.id)}">↓ ${escapeHtml(localizeNodeTitle(d))}</button>`,
              )
              .join('')
          : `<span class="list-card-meta">${escapeHtml(t('drawerLeafHint'))}</span>`;

      const mistakesHtml =
        detail.mistakes.length > 0
          ? detail.mistakes
              .slice(0, 6)
              .map(
                (m) => `
              <div class="list-card" data-open-mistake="${escapeHtml(m.id)}">
                <div class="list-card-top">
                  <span class="lang-tag">${escapeHtml(m.language)}</span>
                  <span class="list-card-meta">×${m.occurrences}</span>
                </div>
                <div class="list-card-title">${escapeHtml(m.explanation.plainTranslation)}</div>
                <div class="list-card-meta">${escapeHtml(m.filePath)}${m.line ? `:${m.line}` : ''}</div>
              </div>
            `,
              )
              .join('')
          : `<p class="list-card-meta">${escapeHtml(t('drawerNoMistakes'))}</p>`;

      bodyEl.innerHTML = `
        <div>
          <p class="body-text">${escapeHtml(localizeNodeSummary(detail.node))}</p>
          <div class="list-card-meta" style="margin-top:8px">
            ${escapeHtml(t('drawerStatsMistakes'))}: ${detail.node.mistakeCount}${escapeHtml(t('drawerTimes'))} · ${escapeHtml(t('drawerStatsStreak'))}: ${detail.node.checkPassStreak}${escapeHtml(t('drawerTimes'))}
          </div>
        </div>

        <button id="drawer-start-check" class="btn-primary">${escapeHtml(t('drawerStartCheck'))}</button>

        <div>
          <div class="card-title"><span>${escapeHtml(t('drawerPrereq'))}</span></div>
          <div class="chip-row">${prereqHtml}</div>
        </div>

        <div>
          <div class="card-title"><span>${escapeHtml(t('drawerDeps'))}</span></div>
          <div class="chip-row">${depHtml}</div>
        </div>

        <div>
          <div class="card-title"><span>${escapeHtml(t('drawerMistakes'))} (${detail.mistakes.length})</span></div>
          <div style="display:flex; flex-direction:column; gap:6px">${mistakesHtml}</div>
        </div>
      `;

      bodyEl.querySelector('#drawer-start-check')?.addEventListener('click', () => {
        this.switchTab('review');
        void this.reviewView.startReviewForNode(detail.node.id);
      });

      bodyEl.querySelectorAll<HTMLButtonElement>('[data-jump]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = this.graphSnapshot?.nodes.find((n) => n.id === btn.dataset.jump);
          if (target) {
            this.graphView.selectNode(target.id);
            void this.openNodeDrawer(target);
          }
        });
      });

      bodyEl.querySelectorAll<HTMLElement>('[data-open-mistake]').forEach((card) => {
        card.addEventListener('click', () => {
          const id = card.dataset.openMistake;
          if (id) {
            this.explainView.setMistakes(this.mistakes, id);
            this.switchTab('explain');
          }
        });
      });
    } catch (err) {
      bodyEl.innerHTML = `<div class="empty-state">${escapeHtml(
        err instanceof Error ? err.message : String(err),
      )}</div>`;
    }
  }

  private showToast(msg: string): void {
    const el = document.getElementById('toast')!;
    el.textContent = msg;
    el.classList.remove('hidden');
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      el.classList.add('hidden');
    }, 3600);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new CodeMentorApp();
  void app.init();
});
