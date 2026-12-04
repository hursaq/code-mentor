import type { ModelPresetPublic } from '@code-mentor/shared';
import type { MentorApiClient } from './api.js';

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

  private render(): void {
    const editing = this.presets.find((p) => p.id === this.editingId) || null;

    this.container.innerHTML = `
      <div class="card">
        <div class="card-title">
          <span>大模型 API 预设（OpenAI 兼容协议 · 支持 DeepSeek / GPT / 本地 Ollama）</span>
          <button id="btn-test-conn" class="btn-primary">测试当前模型连通性</button>
        </div>
        <p class="body-text" style="margin-bottom:12px; color:#9aa3b2">
          安全说明：API Key 仅通过本机加密凭据存储（Windows DPAPI / VS Code SecretStorage），绝不会写入你的代码项目或明文日志。
        </p>

        ${this.presets
          .map(
            (p) => `
          <div class="preset-row ${p.isActive ? 'active' : ''}">
            <div>
              <div><strong>${escapeHtml(p.name)}</strong> ${p.isActive ? '<span class="status-pill mastered" style="margin-left:6px">当前使用中</span>' : ''}</div>
              <div class="list-card-meta">${escapeHtml(p.baseUrl)} · 模型：<code>${escapeHtml(p.model)}</code> · Key：${p.apiKeyMask ? `<code>${escapeHtml(p.apiKeyMask)}</code>` : p.hasApiKey ? '本地免密' : '未配置'}</div>
            </div>
            <div style="display:flex; gap:6px; flex-shrink:0">
              ${!p.isActive ? `<button class="btn-subtle btn-activate" data-id="${escapeHtml(p.id)}">启用</button>` : ''}
              <button class="btn-subtle btn-edit" data-id="${escapeHtml(p.id)}">编辑 / 填 Key</button>
              ${this.presets.length > 1 ? `<button class="btn-danger btn-del" data-id="${escapeHtml(p.id)}">删除</button>` : ''}
            </div>
          </div>
        `,
          )
          .join('')}
      </div>

      <div class="card">
        <div class="card-title">
          <span>${editing ? `编辑预设：${escapeHtml(editing.name)}` : '新增自定义模型预设'}</span>
          ${editing ? `<button id="btn-new-preset" class="btn-subtle">改为新增预设</button>` : ''}
        </div>
        <div class="form-grid">
          <div class="form-field">
            <label>显示名称</label>
            <input id="cfg-name" class="input" placeholder="例如 DeepSeek-Chat" value="${escapeHtml(editing?.name || '')}" />
          </div>
          <div class="form-field">
            <label>Base URL（OpenAI 兼容接口）</label>
            <input id="cfg-url" class="input" placeholder="https://api.deepseek.com/v1" value="${escapeHtml(editing?.baseUrl || '')}" />
          </div>
          <div class="form-field">
            <label>模型名称（Model）</label>
            <input id="cfg-model" class="input" placeholder="deepseek-chat / gpt-4o-mini" value="${escapeHtml(editing?.model || '')}" />
          </div>
          <div class="form-field">
            <label>API Key（留空则保持原有密钥不变）</label>
            <input id="cfg-key" type="password" class="input" placeholder="sk-..." autocomplete="off" />
          </div>
        </div>
        <div style="display:flex; gap:10px; align-items:center; margin-top:6px">
          <button id="btn-save-preset" class="btn-primary">安全保存并启用</button>
        </div>
      </div>

      <div class="card">
        <div class="card-title"><span>本地数据备份与导出</span></div>
        <p class="body-text" style="margin-bottom:12px">所有错题、知识图谱与进化经验全部保存在本机 SQLite 单文件中，支持随时一键导出备份或复习文档：</p>
        <div style="display:flex; gap:10px; flex-wrap:wrap">
          <a class="btn-subtle" style="text-decoration:none" href="${escapeHtml(this.api.getExportUrl('json'))}" target="_blank">导出完整 JSON 备份</a>
          <a class="btn-subtle" style="text-decoration:none" href="${escapeHtml(this.api.getExportUrl('markdown'))}" target="_blank">导出 Markdown 复习手册</a>
        </div>
      </div>
    `;

    this.container.querySelector('#btn-test-conn')?.addEventListener('click', async () => {
      const btn = this.container.querySelector<HTMLButtonElement>('#btn-test-conn')!;
      btn.disabled = true;
      btn.textContent = '测试连接中...';
      try {
        const res = await this.api.testActiveModel();
        this.notify(res.ok ? `✓ ${res.message}` : `✕ ${res.message}`);
      } catch (err) {
        this.notify(err instanceof Error ? err.message : '测试失败');
      } finally {
        btn.disabled = false;
        btn.textContent = '测试当前模型连通性';
      }
    });

    this.container.querySelectorAll<HTMLButtonElement>('.btn-activate').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        if (!id) return;
        const res = await this.api.activateModel(id);
        this.presets = res.presets;
        this.render();
        this.notify('已切换激活模型');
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
        this.notify('已删除预设');
      });
    });

    this.container.querySelector('#btn-new-preset')?.addEventListener('click', () => {
      this.editingId = null;
      this.render();
    });

    this.container.querySelector('#btn-save-preset')?.addEventListener('click', async () => {
      const name = this.container.querySelector<HTMLInputElement>('#cfg-name')?.value.trim() || '';
      const baseUrl = this.container.querySelector<HTMLInputElement>('#cfg-url')?.value.trim() || '';
      const model = this.container.querySelector<HTMLInputElement>('#cfg-model')?.value.trim() || '';
      const apiKey = this.container.querySelector<HTMLInputElement>('#cfg-key')?.value.trim() || '';

      if (!baseUrl || !model) {
        this.notify('请填写完整的 Base URL 和模型名称');
        return;
      }

      try {
        const res = await this.api.saveModel({
          id: this.editingId || undefined,
          name: name || model,
          baseUrl,
          model,
          apiKey: apiKey || undefined,
          isActive: true,
        });
        this.presets = res.presets;
        this.editingId = res.preset.id;
        this.render();
        this.notify('模型预设已安全加密保存并启用');
      } catch (err) {
        this.notify(err instanceof Error ? err.message : '保存失败');
      }
    });
  }
}
