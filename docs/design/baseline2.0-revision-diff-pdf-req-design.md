# baseline2.0-revision-diff-pdf 详细设计与验证设计

> 状态：已确认（随需求授权自动推进，2026-12-20）
> 需求规格：`docs/requirements/baseline2.0-revision-diff-pdf-req.md`
> 影响面：`docs/requirements/baseline2.0-revision-diff-pdf-impact.md`
> 界面契约：`docs/ui/baseline2.0-revision-diff-pdf-ui.md`
> 接口契约：`docs/protocol/baseline2.0-revision-diff-pdf-contract.md`
> 日期：2026-12-20

## 1. 核心设计对象与职责

### 1.1 `src/shared/revision-diff.ts`（纯算法 Diff 引擎）
- 零依赖纯 TypeScript，供渲染进程与单元测试共用。
- `normalizeLines(text)`：统一 CRLF/CR 为 LF，保留空行精度。
- `diffLines(baseline, current)`：基于 LCS 动态规划（超大文档自动降级为前缀/后缀裁剪后计算中段）输出 `equal | add | del` 行序列与 1-based 行号。
- `diffWords(oldText, newText)`：按中文单字、ASCII 词/数字、空白及标点分词，计算行内加强高亮片段。
- `buildDiffHunks(baseline, current)`：合并相邻 `del`/`add` 为 `mod` 块，纯新增为 `add`，纯删除为 `del`，分配稳定块 ID（如 `h-0`、`h-1`）与增删行数统计。
- `applyRevertHunk(current, hunk)`：将右侧当前文本中的指定 hunk 区间替换回 `hunk.oldText`（用于「拒绝」与「← 还原」）。
- `applyAcceptHunk(baseline, hunk)`：将内部基准文本中的指定 hunk 区间更新为 `hunk.newText`（用于「接受」，**绝不写盘/Git**）。
- `buildSplitRows(baseline, current, onlyChanges)` 与 `buildUnifiedRows(baseline, current, onlyChanges)`：生成并排与单栏展示行；`onlyChanges=true` 时保留差异行前后各 1 行上下文并折叠其余未改行。

### 1.2 `src/renderer/src/stores/revisionStore.ts`（会话级修订与对比状态）
- 按 `normalizeDocumentPath(filePath)` 隔离每份文档状态（仅内存会话内保留，`Q-001`）：
  - `tracking: boolean`（默认 `false`）
  - `markupView: 'all' | 'simple' | 'none'`（默认 `'all'`）
  - `baselineSource: 'snapshot' | 'saved' | 'git'`（默认 `'snapshot'`）
  - `snapshotContent: string | null`（首次开启 `tracking` 时锁定当前正文；普通 `Ctrl+S` 不清空，`Q-002`）
  - `baselineOverrides: Partial<Record<'snapshot' | 'saved' | 'git', string>>`（用于「接受」时更新内部基准，绝不修改磁盘/Git）
  - `gitState: { status, content, commit, message }`
  - `activeHunkId: string | null`
  - 对比视图态：`compareBaseline`: `{ kind: 'snapshot' | 'saved' | 'git' | 'file'; filePath?: string; label?: string; content?: string | null; error?: string | null; loading?: boolean }`、`diffLayout: 'split' | 'unified'`（默认 `'split'`）、`onlyChanges: boolean`（默认 `false`）。
- 关键语义：
  - `setTracking(filePath, false)` 只将 `tracking` 置为 `false`，保留全部基准、覆盖与未处理修订。
  - `getEffectiveBaseline(filePath, savedSnapshotContent)` 按 `baselineOverrides[source] ?? rawBaseline` 计算，确保「接受」立即消除对应修订且不影响真实磁盘/Git。
  - 对比视图「← 还原」（`Q-003`）：调用 `applyRevertHunk` 写回编辑器草稿；若当前 `tracking` 开启且对比基准与修订基准相同，差分重算后该块自然消除；若基准不同，则作为普通编辑改动参与修订计算。

### 1.3 `src/main/services/git-service.ts`
- 使用 `node:child_process` 的 `execFile('git', ...)`（无 shell 拼接，杜绝命令注入），统一超时 `8000ms` 与 `maxBuffer: 10 * 1024 * 1024`。
- 步骤：`rev-parse --show-toplevel` 获取仓库根 → 计算相对 POSIX 路径 → `rev-parse --short=7 HEAD` → `show HEAD:<relPath>`。
- 准确区分 `not-repo` / `untracked` / `git-missing` / `timeout` / `error` 并返回可读中文 `message`。

### 1.4 `src/main/services/pdf-export-service.ts` & `src/renderer/src/utils/pdfExport.ts`
- 渲染进程 `preparePdfHtml(markdown, baseFilePath)`：
  - 复用 `renderMarkdownForPreview` 生成净化 HTML（输入来源固定为 `editorStore.content`，即**无标记的当前改后正文**，满足 `AC-011`）。
  - 对 HTML 内 `.mermaid-block` 逐块使用 `mermaid.render`（浅色 `theme: 'default'`, `securityLevel: 'strict'`）替换为内联 SVG；单块语法错误保留源码块并记录 `warnings`，不阻断导出（`Q-004`）。
- 主进程 `buildPdfPrintDocument(html, title)`：
  - 纯函数，输出完整浅色白底 HTML（圆润无衬线 + 等宽字体栈、`@media print`、`break-inside: avoid` 保护 `pre` / `tr` / `.mermaid-block` / `img`、标题 `break-after: avoid`、代码块 `white-space: pre-wrap` 防横向裁剪）。
- 主进程 `exportMarkdownToPdf(parentWindow, request)`：
  - 先弹出 `dialog.showSaveDialog`（取消直接返回 `{ filePath: null, cancelled: true }`）。
  - 创建隐藏离屏 `BrowserWindow`（`show: false`, `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `javascript: false`），加载 `data:text/html;charset=utf-8,...` 或临时 HTML 文件（含 `base` 路径解析本地图片；本地图片等待超时时记入 `warnings` 保留占位继续导出）。
  - 整体渲染超时 `20000ms` → 销毁窗口并中止返回错误。
  - `webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: ... })` → 先写临时文件再 `rename` 为目标路径，异常时 `unlink` 临时文件，确保无半成品 PDF。

### 1.5 UI 组件（严格对照 `docs/ui/baseline2.0-revision-diff-pdf-ui.md`）
- `RoundedDropdown.tsx`：自定义圆角浮层（圆角 `10px`、柔和阴影、细边框、勾选指示、`Escape` / 点击外部关闭，无括号文案）。
- `RevisionSubBar.tsx`：仅 `tracking && surface !== 'compare'` 显示；左侧 `所有标记 / 简单标记 / 无标记` + `修订快照 / 已保存版本 / Git HEAD`；右侧 `‹ n / m ›` · `接受` · `拒绝` · `⋯`（`全部接受` / `全部拒绝`）。
- `CompareView.tsx`：控制栏 `[基准下拉 ▾] vs 当前文档 +n −m` ｜ `并排 | 单栏` ｜ `仅看改动`（无 `→` 箭头）；并排表头标明左基准/右当前文档，中间列 `80px` 显示带文字 **`← 还原`**；无差异空态与异常基准错误态。
- `MarkdownEditor.tsx`：主工具栏左侧分段胶囊 `编辑 | 源码 | 对比`（保留 `大纲`），右侧 `修订` 滑动开关 + 缩放控件。
- `revisionDecorations.ts`（CodeMirror 6）与 `wysiwygRevisionDecorations.ts`（ProseMirror）：`all` 显示增绿/删红划线/改旧红划线+新绿底+左色条；`simple` 仅左色条；`none` 全部隐藏。点击装饰块同步 `activeHunkId`。
- `MenuBar.tsx`：`文件` 菜单分隔线下新增一级项 `导出为 PDF…`，非 Markdown 模式置灰禁用。
- `WorkspaceTreePanel.tsx`：`.md` 文件项悬停快捷 `对比` + 右键菜单 `与当前文档对比`。
- `StatusBar.tsx`：右侧按优先级显示 `对比 · {基准名}`、`{n} 处修订 · Markdown`、否则 `EDITOR_MODE_LABEL[mode]`。
- `theme.css` & `settingsStore.ts`：全应用 UI 与 Markdown/源码/代码/对比视图应用圆润字体回退栈与柔和抗锯齿（`Q-005`），不覆写用户已保存的 `bodyFontSize`/`codeFontSize`。

## 2. 验证设计（完整测试用例清单）

本迭代采用**单元 + 组件集成 + 关键链路模拟 + 人工实机验收**分层验证；所有核心算法、状态机、服务与 UI 交互均须具备自动化 Vitest 单元测试。

| 用例ID | 关联需求 / AC | 测试层级与入口 | 输入与边界场景 | 可观察断言 | 环境或替身 | 执行方 |
|---|---|---|---|---|---|---|
| TC-001 | REQ-001 / AC-001 | 单元；`tests/unit/revision-diff.test.ts` | 相同文本、纯新增、纯删除、段落修改、中文与英文混排、CRLF/LF 换行、表格单元格与代码行变更 | 行号准确、增删改分类准确、词级 diff 能定位中文单字与英文词差异、无重复或越界区间 | 纯函数，无 mock | AI |
| TC-002 | REQ-001 / AC-004 | 单元；`tests/unit/revision-diff.test.ts` | 对新增/删除/修改 hunk 分别执行 `applyAcceptHunk` 与 `applyRevertHunk`；多 hunk 连续操作 | `applyAcceptHunk` 仅更新基准文本并使对应 hunk 消失；`applyRevertHunk` 精确还原右侧当前文本且不破坏相邻行 | 纯函数，无 mock | AI |
| TC-003 | REQ-002 / AC-006/008 | 单元；`tests/unit/revision-diff.test.ts` | `buildSplitRows` 与 `buildUnifiedRows` 在 `onlyChanges=false/true` 与空差异下 | `onlyChanges=true` 折叠无关行并保留前后 1 行上下文；空差异返回空改动统计；单栏含准确 `−`/`+` 标记 | 纯函数，无 mock | AI |
| TC-004 | REQ-001 / AC-002/003 | 单元；`tests/unit/revisionStore.test.ts` | 开启修订锁定快照 → 编辑 → 关闭修订 → 重开修订；依次切换 `simple` / `none` / `all` | 关闭或 `none` 均保留快照与未处理修订；重新开启/切回 `all` 完整恢复 | Zustand store 单测 | AI |
| TC-005 | REQ-001 / AC-004/005 | 单元；`tests/unit/revisionStore.test.ts` | 在 `saved` 与 `git` 基准下执行单条接受/拒绝、全部接受/拒绝、`‹/›` 循环跳转；模拟普通保存不清空 `snapshotContent` | 「接受」仅写 `baselineOverrides` 绝不触发写盘/Git；全部处理后 hunk 数为 0；保存后快照仍保留 | Zustand store 单测 | AI |
| TC-006 | REQ-001/002 / Q-003 | 单元；`tests/unit/revisionStore.test.ts` | 开启修订状态下，分别用同基准与不同基准执行对比视图 `← 还原` | 同基准时对应修订消除；不同基准时修订按新编辑重新计算 | Zustand store 单测 | AI |
| TC-007 | REQ-001/002 / AC-005/009 | 单元；`tests/unit/git-service.test.ts` | 真实临时 Git 仓库读取已提交文件；未跟踪文件；非 Git 目录；非法空路径；git 不可用/超时 | 仓库内返回 `available: true` 及准确内容与 7 位 commit；非仓库/未跟踪返回 `available: false` 与对应 `reason` 且不抛异常 | 临时目录 / mocked `execFile` | AI |
| TC-008 | REQ-003 / AC-010/011/012 | 单元；`tests/unit/pdf-export-service.test.ts` | `buildPdfPrintDocument` 校验浅色背景、圆润字体栈、`@media print` 防截断规则与标题转义；导出取消、渲染超时、写入失败原子清理、局部图片告警 | XSS 标题被转义；取消返回 `cancelled: true`；超时或写入失败清理临时文件并返回 `success: false` 不留半成品；单图失败保留告警 | 临时目录 + mocked Electron `BrowserWindow`/`dialog` | AI |
| TC-009 | REQ-003 / AC-011 | 单元；`tests/unit/pdf-export-renderer.test.ts` | 含未处理修订标记、Mermaid 正常块与语法错误块的 Markdown 调用 `preparePdfHtml` | 始终从纯净改后正文生成 HTML（无红划线）；正常 Mermaid 转为 SVG；语法错误块保留源码并写入 `warnings` | JSDOM + mocked `mermaid` | AI |
| TC-010 | REQ-001 / AC-001/002/003/004 | 组件；`tests/unit/revision-ui.test.tsx` | 渲染 `MarkdownEditor` + `RevisionSubBar` + `RoundedDropdown`：开关显隐、三态下拉无括号文案、跳转、`接受`/`拒绝`/`全部接受`、切换对比时隐藏修订栏 | 关闭开关或切至 `对比` 后次级栏消失；下拉项无括号文字；点击选项更新状态并关闭浮层 | Testing Library + JSDOM | AI |
| TC-011 | REQ-002 / AC-006/007/008/009 | 组件；`tests/unit/compare-view.test.tsx` | 渲染 `CompareView` 与 `WorkspaceTreePanel`：校验 `vs` 文案无 `→`、表头、`← 还原` 带文字按钮、并排/单栏切换、`仅看改动`、无差异空态、错误态、文件树快捷 `对比` | 所有文案与交互精确符合 UI 契约；点击 `← 还原` 触发准确回写；文件树触发正确目标路径 | Testing Library + JSDOM | AI |
| TC-012 | REQ-003 / AC-012 | 组件；`tests/unit/menu-pdf-export.test.tsx` | 渲染 `MenuBar` 分别在 `markdown` 与 `text` 模式下打开 `文件` 菜单 | `导出为 PDF…` 为一级菜单项；非 Markdown 时禁用；Markdown 时可点击触发导出流程 | Testing Library + JSDOM | AI |
| TC-013 | REQ-004 / AC-013 | 单元；`tests/unit/appearance-renderer.test.ts` & 新断言 | 调用 `applyReadingPreferences` 校验圆润字体回退链且不覆写用户已有 `bodyFontSize`/`codeFontSize` | `--font-ui`/`--font-editor`/`--font-mono` 含柔和回退栈；用户自定义字号原样保留 | JSDOM | AI |
| TC-014 | REQ-001/002 / AC-001/003 | 单元；`tests/unit/revision-decorations.test.ts` | 验证 CodeMirror 装饰生成与 ProseMirror 装饰状态在 `all` / `simple` / `none` 下行为 | `all` 含增删改装饰、`simple` 仅左色条、`none` 为空装饰集 | CodeMirror/ProseMirror 状态实例 | AI |
| TC-015 | REQ-001–004 / 回归 | 回归 + 类型 + 构建 | 运行全量 `vitest run`、`electron-vite build`、新增文件 `tsc` 检查 | 全量测试 100% 通过，生产构建成功 | 本地终端 | AI |
| TC-016 | REQ-001–004 / 视觉与实机 | 人工实机验收 | Windows Electron 下核验字体观感、中文输入法、明暗主题对比度、真实 Git 仓库、本地图片+Mermaid PDF 导出及多窗口共存 | 视觉与交互符合 `baseline2.0-revision-diff-pdf-prototype.html` | Windows Electron | 用户 |

## 3. 回退与风险控制

- **大文件保护**：`diffLines` 设安全阈值（如超过 10000 行或大文件采样只读模式），超过时提示不可逐词对比并避免主线程冻结。
- **回退方案**：修订/对比/PDF 均以独立新模块接入，若实机出现问题可局部关闭开关或回退对应提交，不影响现有多窗口、批注和普通编辑。
