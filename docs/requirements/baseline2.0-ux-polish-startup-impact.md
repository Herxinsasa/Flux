# 影响面分析：UX 打磨、Maple Mono 字体包与启动优化（baseline2.0-ux-polish-startup）

- 迭代标识：`baseline2.0-ux-polish-startup`
- 状态：已确认（基于 GitNexus 上游影响面分析与源码直读）

## 1. GitNexus 上游影响面结论

所有目标改动符号已通过 `gitnexus_impact({direction: "upstream"})` 检查，风险结论如下：

| 符号 | 文件路径 | 上游直接调用方 | 影响风险 | 说明 |
|---|---|---|---|---|
| `TitleBar` | `src/renderer/src/components/layout/TitleBar.tsx` | `AppShell` | LOW（3 处） | 仅调整按钮在工具栏内的 DOM 顺序与 CSS |
| `useLayoutStore` | `src/renderer/src/stores/layoutStore.ts` | `AppShell` | LOW（3 处） | 向后兼容扩展字段 `outlineWidth` 与会话级显隐方法 |
| `AppShell` | `src/renderer/src/components/layout/AppShell.tsx` | `App` | LOW（2 处） | 增加无工作区自动隐藏逻辑与非首屏模块懒加载 |
| `EditorRouter` | `src/renderer/src/registry/EditorRouter.tsx` | `AppShell` | LOW（3 处） | `EditorPane` / `MarkdownEditor` 改为 `React.lazy` + `Suspense` |
| `MarkdownEditor` | `src/renderer/src/components/editor/MarkdownEditor.tsx` | `builtinModes` / `EditorRouter` | LOW | 增加大纲拖拽条与 `CompareView` 懒加载 |
| `AppearanceService` | `src/main/services/appearance-service.ts` | 主进程启动/IPC | LOW | 保留历史 `codeFontMigrationVersion` 迁移，追加 `'Cascadia Mono' -> 'Maple Mono'` 迁移 |
| `WindowCoordinator` | `src/main/window-coordinator.ts` | 主进程窗口调度 | LOW（3 处） | 等待 `ready-to-show` 显现窗口（含 mock 与超时兜底） |
| `createWindow` | `src/main/index.ts` | `app.whenReady` / `WindowCoordinator` | LOW（0 处） | 增加 `[startup]` 阶段日志与 `ready-to-show` 衔接 |

## 2. 模块边界与兼容性检查

- **`localStorage` 键兼容**：保持 `flux-layout-v1` 读取与存储格式兼容；旧版本没有 `outlineWidth` 时自动回退到 `220`。
- **单文件 vs 工作区会话隔离**：`setSidebarVisibleSession` 不写入 `localStorage`，确保双击打开 `.txt`/`.md` 后再次打开文件夹仍恢复用户原有侧栏偏好。
- **单元测试桩兼容**：
  - `tests/unit/appearance-service.test.ts` 验证 `'Old' -> 'Cascadia Mono'`，因此新增迁移必须仅当 `monoFontFamily === 'Cascadia Mono'` 时升级为 `'Maple Mono'`，并在单次 `store.set(changes)` 中提交，避免触发多余的 `set` 调用次数断言。
  - `tests/unit/window-coordinator.test.ts` 的轻量 `BrowserWindow` mock 需被兼容（若不存在 `once` 或已立即完成，需走同步/快速显现兜底）。
