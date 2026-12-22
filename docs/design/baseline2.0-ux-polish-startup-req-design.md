# 详细技术设计与测试矩阵（baseline2.0-ux-polish-startup）

- 迭代标识：`baseline2.0-ux-polish-startup`
- 状态：已确认

## 1. 架构与关键改动设计

### 1.1 工作区切换按钮与单文件自动隐藏
1. **`TitleBar.tsx`**：将 `<button title={workspaceVisible ? '隐藏工作区' : '显示工作区'} ...><PanelLeft ... /></button>` 移至 `<MenuBar />` 之前的最左侧操作区（带 `pl-2` 内边距）。
2. **`layoutStore.ts`**：
   - 新增状态 `outlineWidth: number`（默认 `220`，限幅 `160..420`）及 `setOutlineWidth(w)`；
   - 新增 `setSidebarVisibleSession(visible: boolean)`：仅更新内存态 `sidebarVisible` 与 `layoutStore` 订阅者，不修改 `localStorage` 中已保存的偏好；
   - 新增 `restorePersistedSidebarVisible()`：从 `readStored()` 读取持久化的 `sidebarVisible` 恢复会话状态；
   - `toggleSidebar()` 与 `setSidebarVisible()` 继续持久化用户显式切换动作。
3. **`AppShell.tsx` & `fileStore.ts`**：
   - `window.onInitialize`：`payload.workspaceRoot === null` 时调用 `setSidebarVisibleSession(false)`；否则调用 `restorePersistedSidebarVisible()`；
   - `fileStore.openFolder(requestedRoot, initialize)`：在 `!initialize`（用户打开文件夹）时调用 `setSidebarVisibleSession(true)`；
   - `window.onOpenFile` / `document.onOpenReserved`：仅当当前 `useFileStore.getState().workspaceRoot === null` 时保持/设为隐藏，已有工作区时不隐藏；
   - 左侧栏容器仅在非拖拽态启用 `transition: width 160ms cubic-bezier(0.22, 1, 0.36, 1)`，保障切换丝滑且拖拽无粘滞。

### 1.2 Markdown 大纲拖拽调宽与左拖自动收起
1. **`MarkdownEditor.tsx`**：
   - 读取 `outlineWidth` 与 `setOutlineWidth`；
   - `MarkdownOutlineAside` 渲染 `width: outlineWidth`（支持短时间平滑过渡，拖拽态禁用 `transition`）；
   - 右侧紧邻渲染 `<VerticalResizeHandle />`：
     - `onResizeStart` 记录初始宽度 `startWidth`；
     - `onResize(delta)` 计算实时宽度 `rawWidth = startWidth + delta`；
     - 若 `rawWidth < 110`，触发左拖自动收起：调用 `setOutlineOpen(false)` 并保留有效恢复宽度（`>= 160`），不将超小宽度持久化；
     - 否则调用 `setOutlineWidth(rawWidth)`（内部 clamp 到 `160..420`）。

### 1.3 Bundled Maple Mono 与文本/代码显示优化
1. **`theme.css` & `settingsStore.ts` & `schema.ts` & `appearance-service.ts`**：
   - 注册 `@font-face 'Maple Mono'`（`Regular 400`、`SemiBold 600`、`font-display: swap`）；
   - 将 `DEFAULT_READING_PREFERENCES.monoFontFamily` 与 `STORE_DEFAULTS.readingPreferences.monoFontFamily` 更新为 `'Maple Mono'`；
   - `AppearanceService.migrate()` 保留 `codeFontMigrationVersion` 逻辑，新增 `mapleMonoMigrationVersion = 1`，仅当 `monoFontFamily === 'Cascadia Mono'` 时升级为 `'Maple Mono'`；
   - 样式精细化：
     - `.txt` / 空扩展名纯文本：`MiSans`，`line-height: 1.75`，`letter-spacing: 0.012em`；
     - `.py` / 代码 / `.json` / `.log`：`var(--font-mono)`（`Maple Mono` 优先），`line-height: 1.65`，`font-variant-ligatures: contextual`，抗锯齿清晰。
2. **`electron-builder.yml` & `pdf-export-service.ts`**：
   - 拷贝 `MapleMono-Regular.woff2` 到 `resources/fonts/MapleMono-Regular.woff2`；
   - `buildPdfPrintDocument` 注入 `Maple Mono` `@font-face`（若存在且已加载）。

### 1.4 启动耗时优化与窗口平滑显现
1. **`electron.vite.config.ts`**：配置 `build.rollupOptions.output.manualChunks` 将 `milkdown`、`codemirror`、`mermaid`、`hljs`、`katex` 独立分包。
2. **`AppShell.tsx`、`EditorRouter.tsx`、`builtinModes.ts`**：对 `SettingsView`、`SkillPanel`、`HelpView`、`AboutDialog`、`ReviewPanel`、`ChatPanel`、`EditorRouter`、`EditorPane`、`LogViewer`、`MarkdownEditor` 改为 `React.lazy` + 轻量 `<Suspense>`，并在首屏挂载后通过 `requestIdleCallback`（带超时兜底）预加载常用编辑器模块；`MarkdownEditor` 内部保留 `MdWysiwygEditor` 与 `CompareView` 同步切换以避免编辑/源码/对比切换闪烁。
3. **`window-coordinator.ts` & `main/index.ts` & `main.tsx`**：
   - `revealWhenReady(target)` 监听 `target.once('ready-to-show', ...)`（带 `1500ms` 兜底定时器与无 `once` 方法的 mock 兼容，且对 `isVisible()`/`isDestroyed()` 做保护）；
   - 记录主进程启动至窗口创建、`ready-to-show` 及渲染进程挂载完成的 `[startup]` 耗时日志。

## 2. 单元测试与验证矩阵

| 用例编号 | 覆盖模块 | 测试关注点 |
|---|---|---|
| TC-001 | `layoutStore` | `outlineWidth` 默认 `220`、限幅 `160..420` 及持久化读写 |
| TC-002 | `layoutStore` | `setSidebarVisibleSession` 不覆盖 `localStorage`，`restorePersistedSidebarVisible` 可恢复 |
| TC-003 | `TitleBar` | `<PanelLeft />` 工作区按钮渲染在 `<MenuBar />` 之前（最左侧） |
| TC-004 | `AppShell` / `fileStore` | `workspaceRoot === null` 时默认隐藏侧栏；`openFolder` 打开文件夹后显示侧栏 |
| TC-005 | `MarkdownEditor` | 大纲右侧挂载拖拽条，向右/向左拖改宽度，拖至 `< 110px` 自动收起且保留有效恢复宽度 |
| TC-006 | `AppearanceService` & `settingsStore` | 默认等宽字体为 `'Maple Mono'`；`'Cascadia Mono'` 迁移为 `'Maple Mono'`，非默认 `'Old'` 不被越权覆盖 |
| TC-007 | `pdf-export-service` | 提供 `MapleMono-Regular.woff2` 时导出 HTML 注入 `font-family: 'Maple Mono'` |
| TC-008 | `WindowCoordinator` | `BrowserWindow` 具有 `once('ready-to-show')` 时延迟至事件触发再 `show()`；触发兜底超时或无 `once` 时安全 `show()` |
| TC-009 | 全量单测 | 运行 `npm test` 全部通过且无回归 |
| TC-010 | 构建分包验证 | 运行 `npm run build` 成功，对比主入口 `index-*.js` 体积相比 `5,810.40 kB` 显著下降 |
