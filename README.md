<div align="center">

![CodeMentor Banner](./docs/images/banner.png)

# CodeMentor

**面向编程新手的跨编辑器 AI 错题讲解、知识图谱与间隔重复复习插件**

*支持 VS Code · Visual Studio 2022 / 2026 · Dev-C++ / Code::Blocks / Notepad++ / Vim 等老旧编辑器*

[![Languages](https://img.shields.io/badge/Languages-C%20%7C%20C%2B%2B%20%7C%20Python%20%7C%20Java-eab338?style=flat-square)](#为什么做-codementor)
[![Models](https://img.shields.io/badge/LLM-DeepSeek%20%7C%20Gemini%20%7C%20Claude%20%7C%20Qwen%20%7C%20Kimi%20%7C%20GPT-4ec98a?style=flat-square)](#模型配置与隐私安全)
[![UI](https://img.shields.io/badge/UI-中文%20%2F%20English%20·%20Auto%20Light%2FDark-6aa8e8?style=flat-square)](#为什么做-codementor)
[![License](https://img.shields.io/badge/License-MIT-9aa3b2?style=flat-square)](./LICENSE)

</div>

---

## 为什么做 CodeMentor？

大多数代码提示工具只告诉新手“这里报错了，点一下帮你改好”，结果下次依然踩同一个坑。**CodeMentor 把用户当作真正的编程新手**：

- **不只改错，更讲透原理**：仅在**保存文件或编译/运行报错**时静默识别并给出**四段式渐进教学**——① 人话翻译报错 → ② 底层原因与生活比喻 → ③ 一步步修改思路 → ④ 默认折叠的修复前后 Diff（防无脑抄答案，卡住时可随时展开）。
- **实时有向知识图谱**：内置 C / Python / Java 核心心智模型依赖骨架，支持 AI 根据你的真实报错动态扩展新节点。节点以**亮白（已掌握） / 琥珀发光（当前卡点） / 暗灰（未触及）**实时呈现，状态由你的错题与检验结果动态驱动。
- **举一反三的易错复习（Check）**：基于 SM-2 遗忘曲线排序薄弱知识点，结合你的真实历史错题自动轮换生成**找 Bug / 预测输出 / 微改错**微测验，内置历史题目避重与知识图谱关联联想，检验通过自动点亮为「已掌握」。
- **后台静默自我进化记忆**：每次纠错在后台 SQLite 自动沉淀你的个人易错模式与有效教学策略，下一次遇到同类错误时自动联动历史经验、升级讲解角度，越用越懂你。
- **全编辑器通吃，兼容老旧软件**：采用**统一本地核心引擎 + 轻薄适配层**架构，一套学习记忆在 VS Code、Visual Studio 2022/2026 以及 Dev-C++、Code::Blocks、Notepad++、Vim 等老旧编辑器间无缝互通。

---

## 界面实测预览

<table>
  <tr>
    <td width="50%" align="center">
      <b>实时知识图谱（琥珀发光锁定当前薄弱卡点）</b><br/><br/>
      <img src="./docs/images/knowledge-graph-demo.png" alt="CodeMentor 实时知识图谱" width="92%" />
    </td>
    <td width="50%" align="center">
      <b>交互式易错复习（Check 通过自动晋升已掌握）</b><br/><br/>
      <img src="./docs/images/review-check-demo.png" alt="CodeMentor 交互式微测验复习" width="92%" />
    </td>
  </tr>
</table>

---

## 系统架构

```mermaid
flowchart LR
    subgraph Editors["代码编辑器适配层（仅在保存 / 编译 / 运行报错时触发）"]
        VSC["VS Code / Cursor 插件<br/>(原生诊断 + 本机编译器兜底)"]
        VS["Visual Studio 2022 / 2026 插件<br/>(Build / Debug / Save + WebView2)"]
        CLI["老旧编辑器伴侣 CLI<br/>(Dev-C++ / Code::Blocks / Notepad++ / Vim)"]
    end

    subgraph Core["本地核心引擎 @code-mentor/core (127.0.0.1:4789)"]
        API["HTTP + SSE 实时服务<br/>(本机 Token 鉴权)"]
        GRAPH["知识图谱 & 四段式教学引擎<br/>(预置骨架 + AI 动态生长 + 后台经验进化)"]
        REVIEW["SM-2 复习 & 防重复联想出题"]
        DB[("单文件本地 SQLite<br/>~/.code-mentor/data.db")]
        SEC["DPAPI / SecretStorage 安全密钥存储"]
    end

    LLM["OpenAI 兼容大模型 API<br/>(DeepSeek / GPT / 本地 Ollama)"]
    WEB["暗色交互式 Web 看板<br/>(知识图谱 · 新手讲解 · 易错复习)"]

    VSC --> API
    VS --> API
    CLI --> API
    API --> GRAPH
    API --> REVIEW
    GRAPH --> DB
    REVIEW --> DB
    GRAPH --> SEC
    SEC --> LLM
    API --> WEB
```

---

## 跨编辑器支持矩阵

| 编辑器 / 环境 | 接入形态 | 自动报错识别方式 | 共享本地记忆 |
| :--- | :--- | :--- | :---: |
| **VS Code / Cursor / Windsurf** | 原生 `.vsix` 插件 | IDE 诊断 + 未装语言插件时自动调用 `gcc/python/javac` 画红波浪线 | ✅ |
| **Visual Studio 2022 / 2026** | 原生 `.vsix` 扩展 + WebView2 窗口 | 编译失败（Error List）+ 调试运行异常 + 文档保存 | ✅ |
| **Dev-C++ / Code::Blocks / Notepad++ / Vim 等** | 通用伴侣 CLI（`watch` / `run`） | 监听代码目录保存静默检错 + 包装运行捕获段错误 / Traceback | ✅ |

---

## 快速安装与使用

### 方式一：一键智能安装向导（推荐）

1. 前往本仓库右侧 **[Releases](../../releases)** 下载最新打包产物（或克隆本仓库执行 `npm install && npm run build`）。
2. 双击运行根目录的 **`安装 CodeMentor.bat`**。
3. 安装向导会自动扫描电脑上已安装的 **VS Code、Cursor、Visual Studio 2022/2026 以及老旧编辑器**，勾选你希望安装的软件，点击 **「立即安装选中项」** 即可完成全部部署。

### 方式二：从源码构建

> 环境要求：Node.js `v24+`（使用内置 `node:sqlite`，零 C++ 原生模块编译依赖）。

```powershell
# 1. 安装开发依赖并构建全部模块
npm install
npm run build

# 2. 运行端到端自动化测试
npm test

# 3. 打包 VS Code 插件 (.vsix)
npm --workspace code-mentor-vscode run package

# 4. 可选：使用 Visual Studio 2022/2026 MSBuild 编译 VS 插件 (.vsix)
npm run build:vs

# 5. 启动智能安装向导
npm run install:wizard
```

### 老旧编辑器（Dev-C++ / Notepad++ / Vim 等）日常用法

```powershell
# 监听代码目录：任意老编辑器按 Ctrl+S 保存即自动检错讲解并点亮浏览器知识图谱
node packages/cli/dist/index.js watch "D:\你的代码目录"

# 包装编译并运行：捕获运行时段错误 / Python Traceback / Java 异常
node packages/cli/dist/index.js run "D:\你的代码目录\main.c"
```

---

## 模型配置与隐私安全

- **支持 7 大主流大模型原生直连**：内置 **DeepSeek**、**Google Gemini（原生 API）**、**Anthropic Claude（原生 API）**、**通义千问 Qwen**、**Kimi（Moonshot）**、**OpenAI GPT**、**本地 Ollama** 预设，并支持任意 OpenAI 兼容端点自由扩展与一键测试连通性。
- **中 / 英文一键切换 & 深浅色主题自动跟随**：点击顶栏 `EN / 中文` 即可同时切换全站界面、图谱节点标题与 AI 讲解/出题语言；页面自动实时跟随 VS Code、Visual Studio 或操作系统的深色/浅色主题。
- **不硬编码、不落明文**：
  - VS Code 使用官方系统凭据库 `SecretStorage`；
  - 本地独立引擎在 Windows 下通过当前用户 **DPAPI** 加密存储；
  - 所有接口严格脱敏，前端与日志永不回传或打印明文 API Key。
- **纯本地数据主权**：本地引擎仅监听 `127.0.0.1` 并强制校验本机随机令牌 `X-Mentor-Token`；错题、图谱与记忆库全部存在 `~/.code-mentor/data.db`，支持随时一键导出 **JSON 备份** 或 **Markdown 复习手册**。

---

## 项目结构

```text
code-mentor/
├── 安装 CodeMentor.bat           # 自动扫描本机编辑器的图形化一键安装向导
├── scripts/install-wizard.ps1    # 编辑器探测与安装逻辑
├── packages/
│   ├── shared/                   # 跨包共享协议与 TypeScript 类型
│   ├── core/                     # 本地核心引擎（SQLite / 图谱 / 复习 / 自我进化 / HTTP+SSE）
│   ├── web/                      # 深色交互式知识图谱、四段式讲解与微测验前端看板
│   ├── cli/                      # 老旧编辑器通用监听与运行伴侣
│   ├── vscode-ext/               # VS Code / Cursor 原生插件（自包含打包）
│   └── vs-ext/                   # Visual Studio 2022 / 2026 原生 VSIX 扩展
└── docs/images/                  # README 封面与实测配图
```

## License

本项目基于 [MIT License](./LICENSE) 开源。
