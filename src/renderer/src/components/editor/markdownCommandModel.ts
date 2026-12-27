export type MarkdownCommandId =
  | 'quote-ai'
  | 'comment'
  | 'bold'
  | 'italic'
  | 'inline-code'
  | 'blockquote'
  | 'ordered-list'
  | 'unordered-list'
  | 'task-list'
  | 'heading-1'
  | 'heading-2'
  | 'heading-3'
  | 'heading-4'
  | 'heading-5'
  | 'insert-link'
  | 'insert-image'
  | 'insert-table'
  | 'insert-toc'
  | 'insert-code-block'
  | 'insert-divider'

export interface MarkdownCommandItem {
  id: MarkdownCommandId
  label: string
  labelEn: string
  needsSelection?: boolean
}

export interface MarkdownCommandGroup {
  label: '样式' | '段落' | '插入'
  labelEn: 'Style' | 'Paragraph' | 'Insert'
  items: MarkdownCommandItem[]
}

export const MARKDOWN_COMMAND_GROUPS: MarkdownCommandGroup[] = [
  {
    label: '样式',
    labelEn: 'Style',
    items: [
      { id: 'bold', label: '粗体', labelEn: 'Bold', needsSelection: true },
      { id: 'italic', label: '斜体', labelEn: 'Italic', needsSelection: true },
      { id: 'inline-code', label: '代码', labelEn: 'Inline Code', needsSelection: true },
      { id: 'blockquote', label: '引用', labelEn: 'Blockquote', needsSelection: true },
      { id: 'ordered-list', label: '有序列表', labelEn: 'Ordered List', needsSelection: true },
      { id: 'unordered-list', label: '无序列表', labelEn: 'Unordered List', needsSelection: true },
      { id: 'task-list', label: '任务列表', labelEn: 'Task List', needsSelection: true },
    ],
  },
  {
    label: '段落',
    labelEn: 'Paragraph',
    items: [1, 2, 3, 4, 5].map((level) => ({
      id: `heading-${level}` as MarkdownCommandId,
      label: `${['一', '二', '三', '四', '五'][level - 1]}级标题`,
      labelEn: `Heading ${level}`,
    })),
  },
  {
    label: '插入',
    labelEn: 'Insert',
    items: [
      { id: 'insert-link', label: '链接', labelEn: 'Link' },
      { id: 'insert-image', label: '图片', labelEn: 'Image' },
      { id: 'insert-table', label: '表格', labelEn: 'Table' },
      { id: 'insert-toc', label: '目录', labelEn: 'Table of Contents' },
      { id: 'insert-code-block', label: '代码块', labelEn: 'Code Block' },
      { id: 'insert-divider', label: '分割线', labelEn: 'Divider' },
    ],
  },
]
