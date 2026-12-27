<div align="center">

<img src="resources/icon.png" alt="Flux" width="88" />

# Flux

**清爽专注的桌面端 Markdown、代码与日志工作站**

Typora 风格即时编辑 · Word 式词级修订 · 多格式文件对比 · 内置 AI 协作

[下载最新版本](https://github.com/Herxinsasa/Flux/releases/latest) · [更新日志](./ReleaseNote.md) · [使用说明](./src/renderer/src/help/help-content.md)

</div>

---

## 界面预览

<div align="center">
  <img src="resources/screenshots/app-white.png" alt="Flux 界面预览" width="760" />
</div>

---

## 核心特性

### Markdown 创作与修订
- **预览 / 源码 / 对比三态无缝切换**：保活渲染零顿挫，支持 Frontmatter 元数据卡、Mermaid 图表（随视图同步缩放）、表格工具条、本地图片粘贴/拖拽、大纲联动与 `[TOC]` 目录。
- **Word 式修订模式**：一键开启「修订」，支持词/字符级绿色下划线新增与紧凑红色删除线、`所有标记 / 简单标记 / 无标记` 视图切换，以及单处/全部接受与拒绝。
- **统一 `Ctrl/Cmd + 左键` 跳转**：预览、源码与 `[TOC]` 统一支持外链、相对 `.md`（新窗口打开）、标题锚点与 `#L行号` 精准定位。
- **选中批注与评审**：划选文本添加批注、状态流转与回复，支持导出 Markdown / HTML 评审报告。

### 多格式代码、JSON 与日志
- **多语言高亮与对比**：支持 TypeScript、JavaScript、Python、C/C++、JSON、YAML、SQL、HTML、CSS、XML 等；同类型文件与 Git HEAD 均可并排/单栏 Diff，支持 `← 还原` 与本地文件 `→ 写入`。
- **JSON 代码折叠**：支持节点折叠、顶部与右键「全部折叠 / 全部展开」、格式化与压缩。
- **专用日志查看器**：与代码一致的等宽字体排版、`FATAL / ERROR / WARN / INFO / DEBUG` 语义等级着色，以及大日志索引按需加载。

### 丝滑多窗与多格式导出
- **Typora 风格文件流**：多窗口独立编辑、单文件双击专注打开、最近文档/工作区、另存为（`Ctrl+Shift+S`，保留原编码与换行符）及未保存关闭保护。
- **一键导出 PDF / HTML / PNG**：支持浅色白底 A4 PDF、独立 HTML 与完整长图 PNG，自动预渲染 Mermaid 并校验本地图片。
- **清爽一致的视觉体验**：内置 `Inter + HarmonyOS Sans SC + Geist Mono` 字体，开箱跨机一致；支持浅色/深色主题、可拖拽自动收起大纲与侧栏。

### AI 协作与 Skill 扩展（按需启用）
- **多 Provider 支持**：内置 Anthropic、OpenAI、DeepSeek、Kimi、GLM、Qwen 及自定义端点配置。
- **上下文与技能**：支持 `@文件` 引用、选区引用、`/Skill` 技能包与受控文件工具（写入前差异预览确认），并可导出分析报告。

---

## 快速开始

```bash
npm install
npm run dev       # 启动开发预览（HMR）
npm run test      # 运行单元测试
npm run pack:win  # 打包 Windows 安装包与便携版
```

---

## 技术栈

| 类别 | 技术 |
| --- | --- |
| 运行时与框架 | Electron 41 · React 19 · TypeScript · Tailwind CSS 4 |
| 编辑器内核 | Milkdown 7 (ProseMirror) · CodeMirror 6 |
| 渲染与虚拟列表 | markdown-it · highlight.js · Mermaid · react-virtuoso |
| 状态与构建 | Zustand · electron-vite · Vitest · electron-builder |
