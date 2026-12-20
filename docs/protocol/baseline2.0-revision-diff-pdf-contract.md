# baseline2.0-revision-diff-pdf 接口契约

> 状态：已确认（随需求授权自动推进，2026-12-20）
> 关联需求：`docs/requirements/baseline2.0-revision-diff-pdf-req.md`
> 日期：2026-12-20

## 1. 新增 IPC 通道

定义于 `src/shared/ipc-channels.ts`：

| 常量 | 通道名 | 方向 | 职责 |
|---|---|---|---|
| `GIT_READ_HEAD_FILE` | `git:read-head-file` | renderer → main | 读取指定本地文件在 Git `HEAD` 提交中的文本内容 |
| `EXPORT_PDF` | `export:pdf` | renderer → main | 弹出保存对话框并将预渲染 HTML 导出为浅色 PDF 文件 |

## 2. 共享数据类型

定义于 `src/shared/types.ts`（或独立 `src/shared/revision-pdf.ts` 导出并复用）：

### 2.1 `GitHeadFileResult`

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `available` | `boolean` | 是 | 是否成功取得 `HEAD` 内容 |
| `content` | `string` | 否 | `available=true` 时为 `HEAD` UTF-8 文本内容 |
| `commit` | `string` | 否 | 当前短 commit hash（7 位） |
| `reason` | `'not-repo' \| 'untracked' \| 'git-missing' \| 'timeout' \| 'error'` | 否 | `available=false` 时的原因分类 |
| `message` | `string` | 否 | 面向用户的简短中文说明 |

错误/无数据契约：非 Git 仓库、未提交文件或 Git 缺失均返回 `{ success: true, data: { available: false, reason, message } }`，不作为异常抛给 UI。仅非法入参（空路径/非字符串）返回 `{ success: false, error }`。

### 2.2 `PdfExportRequest` & `PdfExportResult`

`PdfExportRequest`:

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `html` | `string` | 是 | 渲染进程已净化且 Mermaid 已转为内联 SVG 的 HTML 片段 |
| `title` | `string` | 是 | 文档标题（用于 PDF 文档 `<title>`） |
| `defaultFilename` | `string` | 是 | 默认导出文件名（如 `doc.pdf`） |
| `baseFilePath` | `string \| null` | 否 | 当前 Markdown 绝对路径，用于解析相对静态资源 |
| `warnings` | `string[]` | 否 | 预渲染阶段已捕获的局部告警（如某 Mermaid 块语法错误已回退源码） |

`PdfExportResult`:

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `filePath` | `string \| null` | 是 | 成功时为输出 PDF 绝对路径；用户取消时为 `null` |
| `cancelled` | `boolean` | 否 | 用户取消保存对话框时为 `true` |
| `warnings` | `string[]` | 否 | 含预渲染及图片加载失败的局部告警列表 |

异常约束：渲染超时或磁盘写入失败返回 `{ success: false, error: string }`，且主进程保证删除临时文件、不残留半成品 PDF。

## 3. Preload 暴露接口

`window.electronAPI`:
- `git.readHeadFile(filePath: string): Promise<IpcResponse<GitHeadFileResult>>`
- `export.pdf(request: PdfExportRequest): Promise<IpcResponse<PdfExportResult>>`
