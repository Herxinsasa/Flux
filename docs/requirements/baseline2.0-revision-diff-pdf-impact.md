# baseline2.0-revision-diff-pdf 影响面分析

> 分析结论：已闭合
> 确认状态：已确认（用户已授权全流程推进，2026-12-20）
> 需求规格：`docs/requirements/baseline2.0-revision-diff-pdf-req.md`
> 界面契约：`docs/ui/baseline2.0-revision-diff-pdf-ui.md`
> 日期：2026-12-20

## 1. 核定等级与流程深度

| 需求ID | 核定等级 | 接口契约 | 测试设计 | UI 原型 | 详细设计 |
|---|---|---|---|---|---|
| REQ-001 | T2 | 启用（Git HEAD 读取） | 启用（单元测试） | 已确认 | 启用 |
| REQ-002 | T2 | 启用（Git HEAD 与本地对照文件） | 启用（单元测试） | 已确认 | 启用 |
| REQ-003 | T2 | 启用（PDF 导出 IPC） | 启用（单元测试） | 已确认 | 启用 |
| REQ-004 | T1 | 不涉及 | 启用（单元测试） | 已确认 | 合并至详设 |

整体按 **T2** 推进，不另建独立概要设计（边界清晰，由详设与接口契约完整覆盖）。

## 2. 受影响链路与符号风险

| 入口 / 符号 | 位置 | 分类 | GitNexus 上游风险 | 影响说明 |
|---|---|---|---|---|
| `MarkdownEditor` | `src/renderer/src/components/editor/MarkdownEditor.tsx` | 直接修改 | LOW（0 直接调用） | 工具栏分段增加「对比」、右侧增加「修订」滑动开关、挂载单行修订次级栏与对比视图 |
| `EditorPane` | `src/renderer/src/components/editor/EditorPane.tsx` | 直接修改 | **HIGH**（1 直接调用 `EditorRouter`，2 执行流，3 模块） | 源码视图挂载 CodeMirror 修订装饰扩展并响应修订点击选中（新增逻辑均受 `mode === 'markdown'` 守卫，不影响 text/json/log） |
| `MdWysiwygEditor` | `src/renderer/src/components/editor/MdWysiwygEditor.tsx` | 直接修改 | LOW | 编辑视图挂载 ProseMirror 修订装饰插件（复用现有批注装饰机制） |
| `MenuBar` | `src/renderer/src/components/layout/MenuBar.tsx` | 直接修改 | LOW（1 直接调用 `AppShell`） | `文件` 菜单分隔线下新增一级项「导出为 PDF…」，非 Markdown 禁用 |
| `StatusBar` | `src/renderer/src/components/layout/StatusBar.tsx` | 直接修改 | LOW（1 直接调用 `AppShell`） | 右侧显示 `对比 · {基准名}`、`{n} 处修订 · Markdown` 或原有标签 |
| `WorkspaceTreePanel` | `src/renderer/src/components/common/WorkspaceTreePanel.tsx` | 直接修改 | LOW（0 直接调用） | `.md` 项悬停快捷「对比」与右键「与当前文档对比」 |
| `registerExportHandlers` | `src/main/ipc/export-handlers.ts` | 直接修改 | LOW（1 直接调用 `registerAllHandlers`） | 注册 `EXPORT_PDF` 与 `GIT_READ_HEAD_FILE` 处理器 |
| `applyReadingPreferences` | `src/renderer/src/stores/settingsStore.ts` | 直接修改 | MEDIUM（4 处 store 内部调用） | 仅优化字体回退链（`FONT_FALLBACKS`），保留用户已有字号、主题持久化与回滚契约 |
| `IPC_CHANNELS` / `preload` / `env.d.ts` | `src/shared/ipc-channels.ts`、`src/preload/index.ts`、`src/renderer/src/env.d.ts` | 公共契约 | LOW | 新增 `GIT_READ_HEAD_FILE` 与 `EXPORT_PDF` 通道及类型声明 |
| `theme.css` | `src/renderer/src/styles/theme.css` | 样式 | — | 全局圆润字体回退、抗锯齿、修订增删改语义色（暗/浅双主题）与圆角浮层样式 |

## 3. 新增独立模块边界

- `src/shared/revision-diff.ts`：纯函数行级/词级 Diff、差异块（Hunk）、还原/接受与并排/单栏行构建引擎。
- `src/renderer/src/stores/revisionStore.ts`：会话级修订状态与对比基准状态管理（独立于 `fileStore` 与 `reviewStore`）。
- `src/renderer/src/components/common/RoundedDropdown.tsx`：可复用圆角浮层下拉菜单。
- `src/renderer/src/components/editor/RevisionSubBar.tsx`：单行修订控制栏。
- `src/renderer/src/components/editor/CompareView.tsx`：并排/单栏对比视图。
- `src/renderer/src/editor/codemirror/revisionDecorations.ts`：CodeMirror 修订装饰扩展。
- `src/renderer/src/components/editor/wysiwygRevisionDecorations.ts`：ProseMirror 修订装饰插件。
- `src/renderer/src/utils/pdfExport.ts`：渲染进程收集「无标记」正文、完成 Mermaid SVG 预渲染与调用导出 IPC。
- `src/main/services/git-service.ts`：安全调用 `git` 读取 `HEAD` 文件内容。
- `src/main/services/pdf-export-service.ts`：离屏无脚本打印 HTML 构建、图片等待、原子写入 PDF。

## 4. 不变边界与回归重点

- 不改动 `fileStore` 文档归属、多窗口锁定、快速切换代次控制与日志索引生命周期。
- 不改动 `reviewStore` 批注锚定、回复与导出逻辑。
- 不改动 `AppearanceService` 持久化字段与字号范围校验，不覆写用户已有 `bodyFontSize`/`codeFontSize`。
- `MarkdownEditor.test.tsx`、`workspace-tree-panel.test.tsx`、`appearance-renderer.test.ts` 与全量现有单测必须保持通过。
