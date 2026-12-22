# 需求规格说明书：UX 打磨、Maple Mono 字体包与启动优化（baseline2.0-ux-polish-startup）

- 迭代标识：`baseline2.0-ux-polish-startup`
- 状态：已确认
- 风险等级：T2

## 1. 背景与目标

基于用户对 Flux v2.0.3 实际使用反馈，本次迭代聚焦四项体验与性能打磨：
1. 工作区切换按钮位置与单文件打开默认隐藏左侧工作区；
2. Markdown 大纲支持拖拽调宽及左拖自动收起；
3. 内置打包 `Maple Mono` 等宽字体并优化 `.txt` / `.py` / 代码文本可读性与切换流畅度；
4. 优化应用启动耗时、消除空白启动闪烁，并补充可观测启动耗时日志。

## 2. 需求清单（REQ）与验收标准（AC）

### REQ-001：工作区切换按钮左置与单文件默认隐藏工作区
- **AC-001.1**：`TitleBar` 中的工作区切换按钮（`<PanelLeft />`）位于左上角 `<MenuBar />` 左侧，具备明确 `aria-pressed` 与提示文本（`隐藏工作区` / `显示工作区`）。
- **AC-001.2**：无工作区窗口（`workspaceRoot === null`）启动或打开单文件时，默认隐藏左侧工作区面板，但不覆盖持久化到 `localStorage` 的文件夹模式侧栏显隐偏好。
- **AC-001.3**：通过 `openFolder` 打开文件夹（无论初始还是手动切换）时恢复或显示左侧工作区；在已打开工作区的窗口中打开第二个文件时保持工作区当前显示状态，不强制隐藏。
- **AC-001.4**：侧栏显隐切换带有平滑过渡动画（非拖拽状态下约 `160ms`）。

### REQ-002：Markdown 大纲宽度可拖拽调节与左拖自动隐藏
- **AC-002.1**：`MarkdownOutlineAside` 右侧挂载 `<VerticalResizeHandle />`，支持指针拖拽实时调整大纲宽度，默认 `220px`，有效范围 `160px–420px` 并持久化于 `useLayoutStore`（`outlineWidth`）。
- **AC-002.2**：当向左拖拽超出收起阈值（`< 110px`）时，自动隐藏大纲（`setOutlineOpen(false)`），同时保留有效且可恢复的宽度（`>= 160px`），再次开启大纲时无需手动拉回。

### REQ-003：内置打包 Maple Mono 字体与文本/代码显示优化
- **AC-003.1**：应用内打包 `MapleMono-Regular.woff2` 与 `MapleMono-SemiBold.woff2`（`src/renderer/src/assets/fonts/`）并在 `theme.css` 注册 `@font-face 'Maple Mono'`。
- **AC-003.2**：代码、`.json`、`.log` 及 Markdown 源码默认使用 `Maple Mono`（保留中文向 `MiSans` 回退），设置更舒适的行高与上下文连字；纯 `.txt` 与未命名纯文本保留 `MiSans` 并优化行高（`1.75`）与字距。
- **AC-003.3**：`DEFAULT_READING_PREFERENCES`、`STORE_DEFAULTS` 与 `AppearanceService.migrate()` 将既有默认 `'Cascadia Mono'` 一次性迁移为 `'Maple Mono'`，不覆盖用户显式自定义的其他字体。
- **AC-003.4**：`electron-builder.yml` 打包导出 PDF 所需的 `MapleMono-Regular.woff2`，`pdf-export-service` 在导出打印 HTML 中按需注入 `Maple Mono`。

### REQ-004：启动耗时优化与窗口平滑显现
- **AC-004.1**：`WindowCoordinator.create` 避免在 `ready-to-show` 前同步 `show()` 造成白屏闪烁，结合安全兜底定时器与测试桩兼容逻辑显现窗口。
- **AC-004.2**：`electron.vite.config.ts` 拆分独立重型渲染依赖包（`codemirror`、`milkdown`、`mermaid`、`hljs`、`katex`）；`AppShell`、`EditorRouter`、`MarkdownEditor` 懒加载非首屏重组件并在空闲时预热，显著降低主入口 JS 解析体积并保持切换流畅。
- **AC-004.3**：主进程与渲染进程输出 `[startup]` 耗时打点，便于实测冷启动就绪耗时。
