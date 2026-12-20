# baseline2.0-revision-diff-pdf 开发计划

> 需求规格：`docs/requirements/baseline2.0-revision-diff-pdf-req.md`
> 影响面：`docs/requirements/baseline2.0-revision-diff-pdf-impact.md`
> 详细设计与验证设计：`docs/design/baseline2.0-revision-diff-pdf-req-design.md`
> 接口契约：`docs/protocol/baseline2.0-revision-diff-pdf-contract.md`
> 界面契约：`docs/ui/baseline2.0-revision-diff-pdf-ui.md`

## 1. 任务拆分

| 任务ID | 目标 | 关联需求 | 对应测试用例 | 状态 |
|---|---|---|---|---|
| TASK-001 | 实现纯函数 Diff 与 Hunk 引擎（`src/shared/revision-diff.ts`） | REQ-001、REQ-002 | TC-001、TC-002、TC-003 | 已完成 |
| TASK-002 | 实现会话级修订与对比状态 store（`src/renderer/src/stores/revisionStore.ts`） | REQ-001、REQ-002 | TC-004、TC-005、TC-006 | 已完成 |
| TASK-003 | 新增 IPC 契约、Git 读取服务、PDF 导出服务及预加载/类型声明 | REQ-001、REQ-002、REQ-003 | TC-007、TC-008 | 已完成 |
| TASK-004 | 实现渲染端 PDF 预渲染工具、菜单入口与圆润字体基线/主题语义色 | REQ-003、REQ-004 | TC-009、TC-012、TC-013 | 已完成 |
| TASK-005 | 实现 `RoundedDropdown`、`RevisionSubBar`、`CompareView`、编辑器装饰与状态栏/文件树集成 | REQ-001、REQ-002、REQ-004 | TC-010、TC-011、TC-014 | 已完成 |
| TASK-006 | 编写全部单元测试与组件测试（TC-001 至 TC-014）并执行全量验证与构建 | REQ-001 至 REQ-004 | TC-001 至 TC-015 | 已完成 |

## 2. 验证门禁

| 验证ID | 验证项 | 执行主体 | 状态 |
|---|---|---|---|
| VERIFY-001 | 单元测试 TC-001 至 TC-014 全部通过 | AI | 已通过（95 文件 / 502 项全量通过） |
| VERIFY-002 | 全量 `npm test` 与 `npm run build` 通过 | AI | 已通过 |
| VERIFY-003 | `git diff` 与独立代码审查通过 | AI | 有条件通过（5 项 Important 均复审关闭；顺手修复双解码 Suggestion） |
| VERIFY-004 | Windows Electron 实机验收（TC-016） | 用户 | 待用户验收 |
