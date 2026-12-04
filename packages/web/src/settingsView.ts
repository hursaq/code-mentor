import type { ModelPresetPublic, ModelProvider } from '@code-mentor/shared';
import type { MentorApiClient } from './api.js';
import { localizeProvider, t } from './i18n.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class SettingsView {
  private presets: ModelPresetPublic[] = [];
  private editingId: string | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly api: MentorApiClient,
    private readonly notify: (msg: string) => void,
  ) {}

  async refresh(): Promise<void> {
    const mRes = await this.api.listModels();
    this.presets = mRes.presets;
    this.render();
  }

  rerender(): void {
    this.render();
  }

  private render(): void {
    const editing = this.presets.find((p) => p.id === this.editingId) || null;
    const currentProvider: ModelProvider = editing?.provider || 'openai';

    this.container.innerHTML = `
      <div class="card">
        <div class="card-title">
          <span>${escapeHtml(t('settingsHeader'))}</span>
          <button id="btn-test-conn" class="btn-primary">${escapeHtml(t('btnTestConn'))}</button>
        </div>
        <p class="body-text" style="margin-bottom:12px; opacity:0.85">${escapeHtml(t('securityNote'))}</p>

        ${this.presets
          .map(
            (p) => `
          <div class="preset-row ${p.isActive ? 'active' : ''}">
            <div>
              <div>
                <strong>${escapeHtml(p.name)}</strong>
                <span class="lang-tag" style="margin-left:6px">${escapeHtml(localizeProvider(p.provider))}</span>
                ${p.isActive ? `<span class="status-pill mastered" style="margin-left:6px">${escapeHtml(t('badgeActive'))}</span>` : ''}
              </div>
              <div class="list-card-meta">${escapeHtml(p.baseUrl)} · <code>${escapeHtml(p.model)}</code> · Key: ${p.apiKeyMask ? `<code>${escapeHtml(p.apiKeyMask)}</code>` : p.hasApiKey ? escapeHtml(t('keyLocal')) : escapeHtml(t('keyUnset'))}</div>
            </div>
            <div style="display:flex; gap:6px; flex-shrink:0; flex-wrap:wrap">
              ${!p.isActive ? `<button class="btn-subtle btn-activate" data-id="${escapeHtml(p.id)}">${escapeHtml(t('btnActivate'))}</button>` : ''}
              <button class="btn-subtle btn-edit" data-id="${escapeHtml(p.id)}">${escapeHtml(t('btnEdit'))}</button>
              ${this.presets.length > 1 ? `<button class="btn-danger btn-del" data-id="${escapeHtml(p.id)}">${escapeHtml(t('btnDelete'))}</button>` : ''}
            </div>
          </div>
        `,
          )
          .join('')}
      </div>

      <div class="card">
        <div class="card-title">
          <span>${editing ? `${escapeHtml(t('formEditTitle'))}${escapeHtml(editing.name)}` : escapeHtml(t('formAddTitle'))}</span>
          ${editing ? `<button id="btn-new-preset" class="btn-subtle">${escapeHtml(t('btnSwitchAdd'))}</button>` : ''}
        </div>
        <div class="form-grid">
          <div class="form-field">
            <label>${escapeHtml(t('labelDisplayName'))}</label>
            <input id="cfg-name" class="input" placeholder="DeepSeek / Gemini / Claude / Qwen / Kimi" value="${escapeHtml(editing?.name || '')}" />
          </div>
          <div class="form-field">
            <label>${escapeHtml(t('labelProvider'))}</label>
            <select id="cfg-provider" class="input">
              <option value="openai" ${currentProvider === 'openai' ? 'selected' : ''}>${escapeHtml(localizeProvider('openai'))}</option>
              <option value="gemini" ${currentProvider === 'gemini' ? 'selected' : ''}>${escapeHtml(localizeProvider('gemini'))}</option>
              <option value="anthropic" ${currentProvider === 'anthropic' ? 'selected' : ''}>${escapeHtml(localizeProvider('anthropic'))}</option>
            </select>
          </div>
          <div class="form-field">
            <label>${escapeHtml(t('labelBaseUrl'))}</label>
            <input id="cfg-url" class="input" placeholder="https://api.deepseek.com/v1" value="${escapeHtml(editing?.baseUrl || '')}" />
          </div>
          <div class="form-field">
            <label>${escapeHtml(t('labelModelName'))}</label>
            <input id="cfg-model" class="input" placeholder="deepseek-chat / gemini-2.5-flash / claude-sonnet-4-20250514" value="${escapeHtml(editing?.model || '')}" />
          </div>
          <div class="form-field">
            <label>${escapeHtml(t('labelApiKey'))}</label>
            <input id="cfg-key" type="password" class="input" placeholder="sk-... / AIza..." autocomplete="off" />
          </div>
        </div>
        <div style="display:flex; gap:10px; align-items:center; margin-top:6px">
          <button id="btn-save-preset" class="btn-primary">${escapeHtml(t('btnSavePreset'))}</button>
        </div>
      </div>

      <div class="card">
        <div class="card-title"><span>${escapeHtml(t('backupTitle'))}</span></div>
        <p class="body-text" style="margin-bottom:12px">${escapeHtml(t('backupDesc'))}</p>
        <div style="display:flex; gap:10px; flex-wrap:wrap">
          <a class="btn-subtle" style="text-decoration:none" href="${escapeHtml(this.api.getExportUrl('json'))}" target="_blank">${escapeHtml(t('btnExportJson'))}</a>
          <a class="btn-subtle" style="text-decoration:none" href="${escapeHtml(this.api.getExportUrl('markdown'))}" target="_blank">${escapeHtml(t('btnExportMd'))}</a>
        </div>
      </div>
    `;

    this.container.querySelector('#btn-test-conn')?.addEventListener('click', async () => {
      const btn = this.container.querySelector<HTMLButtonElement>('#btn-test-conn')!;
      btn.disabled = true;
      btn.textContent = t('btnTesting');
      try {
        const res = await this.api.testActiveModel();
        this.notify(res.ok ? `✓ ${res.message}` : `✕ ${res.message}`);
      } catch (err) {
        this.notify(err instanceof Error ? err.message : 'Error');
      } finally {
        btn.disabled = false;
        btn.textContent = t('btnTestConn');
      }
    });

    this.container.querySelectorAll<HTMLButtonElement>('.btn-activate').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        if (!id) return;
        const res = await this.api.activateModel(id);
        this.presets = res.presets;
        this.render();
        this.notify(t('toastSwitched'));
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('.btn-edit').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editingId = btn.dataset.id || null;
        this.render();
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('.btn-del').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        if (!id) return;
        const res = await this.api.deleteModel(id);
        this.presets = res.presets;
        if (this.editingId === id) this.editingId = null;
        this.render();
        this.notify(t('toastDeleted'));
      });
    });

    this.container.querySelector('#btn-new-preset')?.addEventListener('click', () => {
      this.editingId = null;
      this.render();
    });

    this.container.querySelector('#btn-save-preset')?.addEventListener('click', async () => {
      const name = this.container.querySelector<HTMLInputElement>('#cfg-name')?.value.trim() || '';
      const provider = (this.container.querySelector<HTMLSelectElement>('#cfg-provider')?.value ||
        'openai') as ModelProvider;
      const baseUrl = this.container.querySelector<HTMLInputElement>('#cfg-url')?.value.trim() || '';
      const model = this.container.querySelector<HTMLInputElement>('#cfg-model')?.value.trim() || '';
      const apiKey = this.container.querySelector<HTMLInputElement>('#cfg-key')?.value.trim() || '';

      if (!baseUrl || !model) {
        this.notify(t('toastFillUrlModel'));
        return;
      }

      try {
        const res = await this.api.saveModel({
          id: this.editingId || undefined,
          name: name || model,
          provider,
          baseUrl,
          model,
          apiKey: apiKey || undefined,
          isActive: true,
        });
        this.presets = res.presets;
        this.editingId = res.preset.id;
        this.render();
        this.notify(t('toastSaved'));
      } catch (err) {
        this.notify(err instanceof Error ? err.message : 'Error');
      }
    });
  }
}
